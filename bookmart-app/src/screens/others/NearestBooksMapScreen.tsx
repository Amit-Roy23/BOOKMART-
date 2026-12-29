import { api } from "@/api/clients";
import BooksBottomSheet from "@/components/map/BooksBottomSheet";
import GoogleMapView, { type MapViewHandle } from "@/components/map/GoogleMapView";
import UserLocationButton from "@/components/map/UserLocationButton";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { rem } from "@/utils/responsive";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";
import { router, useNavigation, useRoute } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dimensions,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
const { width, height } = Dimensions.get("window");

// Used only when the phone gives no location at all (GPS off or permission denied)
const MOCK_USER_LOCATION = {
  latitude: 22.8943,
  longitude: 88.4239,
};

const SEARCH_RADIUS_KM = 50; // books shown on the map, nearest first
const NEARBY_RING_METERS = 1000; // the dashed "walking distance" ring
const formatKm = (km: number) =>
  km < 1 ? `${Math.round(km * 1000)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
/** The Android emulator's built-in GPS position (Googleplex, California). */
const isEmulatorDefault = (p: { latitude: number; longitude: number }) =>
  Math.abs(p.latitude - 37.422) < 0.01 && Math.abs(p.longitude + 122.084) < 0.01;
/** ~1 km grid: refetch books only when the user has really moved, not on every GPS tick. */
const gridKey = (v: number) => v.toFixed(2);

// Memoized Category Chip component
const CategoryChip = React.memo(
  ({
    cat,
    isActive,
    onPress,
  }: {
    cat: { id: string; name: string };
    isActive: boolean;
    onPress: (id: string) => void;
  }) => {
    const handlePress = useCallback(() => {
      onPress(cat.id);
    }, [cat.id, onPress]);

    return (
      <TouchableOpacity
        style={[styles.categoryChip, isActive && styles.categoryChipActive]}
        onPress={handlePress}
        activeOpacity={0.8}
      >
        <Text style={[styles.categoryText, isActive && styles.categoryTextActive]}>{cat.name}</Text>
      </TouchableOpacity>
    );
  }
);

const NearestBooksMapScreen = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const mapRef = useRef<MapViewHandle>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const hasCenteredRef = useRef(false);
  const prevLocationRef = useRef<{ latitude: number; longitude: number } | null>(null);

  const [bottomSheetVisible, setBottomSheetVisible] = useState(true);
  const [userLocation, setUserLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<string>(route.params?.categoryId || "all");
  const [searchQuery, setSearchQuery] = useState("");

  const [routeCoords, setRouteCoords] = useState<{ latitude: number; longitude: number }[]>([]);
  const [routeInfo, setRouteInfo] = useState<{ distance: string; duration: string } | null>(null);

  // Location permission & status flags
  const [locationPermissionStatus, setLocationPermissionStatus] = useState<"checking" | "granted" | "denied">(
    "checking"
  );
  const [locationServicesEnabled, setLocationServicesEnabled] = useState<boolean>(true);
  const [isUsingMockLocation, setIsUsingMockLocation] = useState<boolean>(false);

  // Fetch user profile
  const { data: userProfile } = useQuery({
    queryKey: ["userProfile"],
    queryFn: async () => {
      const response = await api.get("/api/v1/core/profile/me/");
      return response.data;
    },
  });

  // Fetch real listings
  // Books for sale near the user, with their real coordinates, nearest first.
  // The category filter runs on the server, so every pin is a real book in that category.
  const latKey = userLocation ? gridKey(userLocation.latitude) : null;
  const lngKey = userLocation ? gridKey(userLocation.longitude) : null;
  const { data: listingsData, isFetching: loadingBooks } = useQuery({
    queryKey: ["map-nearby", latKey, lngKey, activeCategoryId],
    enabled: !!userLocation,
    queryFn: async () => {
      const params = {
        lat: userLocation!.latitude,
        lng: userLocation!.longitude,
        page_size: 100,
        ...(activeCategoryId !== "all" ? { genre: activeCategoryId } : {}),
      };
      const near = (
        await api.get("/api/v1/marketplace/listings/nearby/", { params: { ...params, radius: SEARCH_RADIUS_KM } })
      ).data;
      if ((near?.results ?? near ?? []).length > 0) return { ...near, widened: false };
      // Nothing close by: show the nearest books at any distance rather than an empty map
      const any = (
        await api.get("/api/v1/marketplace/listings/nearby/", { params: { ...params, radius: "any", page_size: 30 } })
      ).data;
      return { ...any, widened: true };
    },
  });
  const widened = !!listingsData?.widened;

  // Fetch categories (genres)
  const { data: genresData } = useQuery({
    queryKey: ["genres"],
    queryFn: async () => {
      const response = await api.get("/api/v1/book/genres/");
      return response.data;
    },
  });

  const FIXED_CATEGORIES = useMemo(
    () => [
      { id: "all", name: "All", slug: "all" },
      { id: "fiction", name: "Fiction", slug: "fiction" },
      { id: "academic", name: "Academic", slug: "academic" },
      { id: "self-help", name: "Self Help", slug: "self-help" },
      { id: "biography", name: "Biography", slug: "biography" },
      { id: "business", name: "Business", slug: "business" },
      { id: "literature", name: "Literature", slug: "literature" },
      { id: "comics", name: "Comics", slug: "comics" },
      { id: "others", name: "Others", slug: "others" },
    ],
    []
  );

  const categories = FIXED_CATEGORIES;

  const handleCategoryPress = useCallback((categoryId: string) => {
    setActiveCategoryId(categoryId);
    setSelectedBookId(null);
  }, []);

  const processedBooks = useMemo(() => {
    const rawListings: any[] = Array.isArray(listingsData) ? listingsData : listingsData?.results || [];

    let books = rawListings
      .map((item: any) => {
        const lat = parseFloat(item.latitude);
        const lng = parseFloat(item.longitude);
        // A pin must be where the book really is: skip listings without a valid location
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;

        const firstGenre = item.book?.genres?.[0];
        const genreName = typeof firstGenre === "string" ? firstGenre : firstGenre?.name || "General";
        const images: any[] = item.listing_images ?? [];
        const front = images.find((img) => String(img.label || "").toUpperCase() === "FRONT_COVER");

        return {
          id: String(item.id),
          title: item.book?.title || item.title || "Untitled Book",
          author:
            item.book?.authors?.map((a: any) => (typeof a === "string" ? a : a.name)).join(", ") || "Unknown Author",
          price: typeof item.price === "number" ? item.price : parseFloat(item.price) || 0,
          imageUri:
            front?.image_url ||
            images[0]?.image_url ||
            item.book?.cover_url ||
            "https://images.unsplash.com/photo-1543002588-bfa74002ed7e?w=300&h=440&fit=crop",
          latitude: lat,
          longitude: lng,
          distanceKm: typeof item.distance_km === "number" ? item.distance_km : undefined,
          genre: genreName,
          condition: item.condition || "GOOD",
          sellerName: item.seller?.full_name || "Seller",
        };
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);

    // Search within what is on the map
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      books = books.filter(
        (b) =>
          b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q) || b.genre.toLowerCase().includes(q)
      );
    }

    return books;
  }, [listingsData, searchQuery]);

  // Route origin rounded to ~100 m so the route is not refetched on every GPS update
  const routeOrigin = useMemo(
    () =>
      userLocation
        ? { latitude: +userLocation.latitude.toFixed(3), longitude: +userLocation.longitude.toFixed(3) }
        : null,
    [userLocation && userLocation.latitude.toFixed(3), userLocation && userLocation.longitude.toFixed(3)]
  );

  // OSRM route fetcher
  useEffect(() => {
    if (selectedBookId && routeOrigin) {
      const book = processedBooks.find((b: any) => b.id === selectedBookId);
      if (book?.latitude && book?.longitude) {
        fetch(
          `https://router.project-osrm.org/route/v1/driving/${routeOrigin.longitude},${routeOrigin.latitude};${book.longitude},${book.latitude}?overview=full&geometries=geojson`
        )
          .then((res) => res.json())
          .then((data) => {
            if (data.routes && data.routes.length > 0) {
              const coords = data.routes[0].geometry.coordinates.map((coord: any) => ({
                latitude: coord[1],
                longitude: coord[0],
              }));
              setRouteCoords(coords);

              const distKm = (data.routes[0].distance / 1000).toFixed(1);
              const durMin = Math.round(data.routes[0].duration / 60);
              setRouteInfo({ distance: `${distKm} km`, duration: `${durMin} min` });
            }
          })
          .catch((err) => console.log("OSRM Error:", err));
      }
    } else {
      setRouteCoords([]);
      setRouteInfo(null);
    }
  }, [selectedBookId, routeOrigin, processedBooks]);

  // Robust location requester
  const requestLocation = useCallback(async () => {
    try {
      setLocationPermissionStatus("checking");
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      setLocationServicesEnabled(servicesEnabled);

      if (!servicesEnabled) {
        setIsUsingMockLocation(true);
        setUserLocation(MOCK_USER_LOCATION);
        setLocationPermissionStatus("denied");
        return;
      }

      const { status } = await Location.requestForegroundPermissionsAsync();
      setLocationPermissionStatus(status === "granted" ? "granted" : "denied");

      if (status !== "granted") {
        setIsUsingMockLocation(true);
        setUserLocation(MOCK_USER_LOCATION);
        return;
      }

      const apply = (coords: { latitude: number; longitude: number }) => {
        setUserLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setIsUsingMockLocation(false);
      };

      // 1. Show a recent, accurate cached fix instantly (under 2 minutes old, within 100 m)
      const recent = await Location.getLastKnownPositionAsync({ maxAge: 120000, requiredAccuracy: 100 }).catch(
        () => null
      );
      if (recent?.coords) apply(recent.coords);

      // 2. Ask the GPS for a fresh, precise fix (never trust an old cached point as "exact")
      const fresh = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 15000)),
      ]);
      if (fresh?.coords) {
        apply(fresh.coords);
      } else if (!recent) {
        // GPS is slow (indoors): an older fix is still far better than a default city
        const old = await Location.getLastKnownPositionAsync({}).catch(() => null);
        if (old?.coords) apply(old.coords);
        else {
          setIsUsingMockLocation(true);
          setUserLocation(MOCK_USER_LOCATION);
        }
      }

      // 3. Keep the position live while the map is open (walking towards a seller)
      watchRef.current?.remove();
      watchRef.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, distanceInterval: 15, timeInterval: 5000 },
        (pos) => apply(pos.coords)
      ).catch(() => null);
    } catch (error) {
      console.error("Error checking location setup:", error);
      setIsUsingMockLocation(true);
      setUserLocation(MOCK_USER_LOCATION);
      setLocationPermissionStatus("denied");
    }
  }, []);

  useEffect(() => {
    requestLocation();
    return () => {
      watchRef.current?.remove();
      watchRef.current = null;
    };
  }, [requestLocation]);

  // Centre on the user once, on the first real fix; later GPS updates move the dot, not the camera
  useEffect(() => {
    if (!userLocation) return;
    if (!hasCenteredRef.current || isUsingMockLocation) {
      mapRef.current?.centerOnUser();
      if (!isUsingMockLocation) hasCenteredRef.current = true;
    }
  }, [userLocation, isUsingMockLocation]);

  // Frame the user and the nearest books together, so the pins are actually on screen
  const framedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!userLocation || !processedBooks.length || searchQuery) return;
    const key = `${latKey},${lngKey},${activeCategoryId}`;
    if (framedKey.current === key) return;
    framedKey.current = key;
    const nearest = processedBooks.slice(0, widened ? 3 : 8);
    const t = setTimeout(
      () =>
        mapRef.current?.fitToCoordinates([
          { latitude: userLocation.latitude, longitude: userLocation.longitude },
          ...nearest.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
        ]),
      400
    );
    return () => clearTimeout(t);
  }, [processedBooks, userLocation, latKey, lngKey, activeCategoryId, widened, searchQuery]);

  const nearestKm = processedBooks[0]?.distanceKm;
  const sheetNotice =
    loadingBooks && !listingsData
      ? "Finding books near you…"
      : !processedBooks.length
        ? searchQuery
          ? `No books match "${searchQuery.trim()}".`
          : activeCategoryId !== "all"
            ? "No books for sale in this category yet."
            : "No books for sale yet. Be the first to list one!"
        : widened
          ? `No books within ${SEARCH_RADIUS_KM} km. The nearest ${processedBooks.length === 1 ? "book is" : "books are"}${
              nearestKm !== undefined ? ` ${formatKm(nearestKm)} away` : " further away"
            }.`
          : null;

  const handleBookPress = useCallback(
    (book: any) => {
      setSelectedBookId((prev) => {
        const isClosing = prev === book.id;
        const newSelectedId = isClosing ? null : book.id;
        if (!isClosing && book.latitude && book.longitude && userLocation) {
          mapRef.current?.fitToCoordinates([
            { latitude: userLocation.latitude, longitude: userLocation.longitude },
            { latitude: book.latitude, longitude: book.longitude },
          ]);
        }
        return newSelectedId;
      });
      setBottomSheetVisible(true);
    },
    [userLocation]
  );

  const handleCenterLocation = useCallback(() => {
    mapRef.current?.centerOnUser();
  }, []);

  const handleToggleScreen = useCallback(() => {
    router.push({
      pathname: "/(screens)/NearestBooks",
      params: { categoryId: activeCategoryId },
    });
  }, [activeCategoryId]);

  const handleOpenSettings = useCallback(() => {
    if (Platform.OS === "ios") {
      Linking.openURL("app-settings:");
    } else {
      Linking.openSettings();
    }
  }, []);

  if (!userLocation && locationPermissionStatus === "checking") {
    return (
      <View style={[styles.container, styles.centerContent]}>
        <Text style={styles.loadingText}>Initializing Map...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <GoogleMapView
        ref={mapRef}
        userLocation={userLocation}
        isRealLocation={!isUsingMockLocation && locationPermissionStatus === "granted"}
        books={processedBooks}
        selectedBookId={selectedBookId}
        onBookPress={handleBookPress}
        routeCoords={routeCoords}
        radiusMeters={NEARBY_RING_METERS}
      />

      <LinearGradient
        colors={["rgba(255,255,255,1)", "rgba(255,255,255,0.8)", "transparent"]}
        style={[styles.headerGradient, { paddingTop: insets.top + SPACING.sm }]}
        pointerEvents="box-none"
      >
        {!isUsingMockLocation && userLocation && isEmulatorDefault(userLocation) && (
          <View style={styles.warningBanner}>
            <Ionicons name="warning-outline" size={16} color={COLORS.white} style={{ marginRight: 6 }} />
            <Text style={styles.warningBannerText} numberOfLines={2}>
              Your device reports a test location (Google HQ, USA). On an emulator, set it in Extended controls →
              Location.
            </Text>
          </View>
        )}
        {isUsingMockLocation && (
          <View style={styles.warningBanner}>
            <Ionicons name="location-outline" size={16} color={COLORS.white} style={{ marginRight: 6 }} />
            <Text style={styles.warningBannerText} numberOfLines={1}>
              {!locationServicesEnabled
                ? "GPS is disabled. Showing default location."
                : "Location denied. Showing default location."}
            </Text>
            <TouchableOpacity
              style={styles.warningBannerAction}
              onPress={!locationServicesEnabled ? requestLocation : handleOpenSettings}
              activeOpacity={0.8}
            >
              <Text style={styles.warningBannerActionText}>{!locationServicesEnabled ? "Retry" : "Enable"}</Text>
            </TouchableOpacity>
          </View>
        )}
        <View style={styles.headerTopRow}>
          <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="chevron-back" size={28} color={COLORS.primary} />
          </TouchableOpacity>

          <View style={styles.searchContainer}>
            <Ionicons name="search-outline" size={20} color={COLORS.primary} style={styles.searchIcon} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search"
              placeholderTextColor={COLORS.textMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>
        </View>

        <View style={styles.categoriesRow}>
          <TouchableOpacity onPress={handleToggleScreen} style={styles.filterBtn}>
            <Ionicons name="list" size={22} color={COLORS.primary} />
          </TouchableOpacity>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoriesScroll}>
            {categories.map((cat) => {
              const isActive = activeCategoryId === cat.id;
              return <CategoryChip key={cat.id} cat={cat} isActive={isActive} onPress={handleCategoryPress} />;
            })}
          </ScrollView>
        </View>
      </LinearGradient>

      <View style={[styles.locationButtonContainer, { bottom: insets.bottom + (bottomSheetVisible ? 290 : 80) }]}>
        <UserLocationButton onPress={handleCenterLocation} />
      </View>

      {routeInfo && (
        <Animated.View entering={FadeIn} exiting={FadeOut} style={[styles.routeBadge, { top: insets.top + 100 }]}>
          <Ionicons name="car" size={16} color={COLORS.white} style={{ marginRight: 6 }} />
          <Text style={styles.routeBadgeText}>
            {routeInfo.duration} ({routeInfo.distance})
          </Text>
        </Animated.View>
      )}

      {!bottomSheetVisible && (
        <TouchableOpacity
          style={[styles.listToggleButton, { bottom: insets.bottom + 20 }]}
          onPress={() => setBottomSheetVisible(true)}
        >
          <Ionicons name="list" size={20} color={COLORS.white} style={{ marginRight: 8 }} />
          <Text style={styles.listToggleText}>List View</Text>
        </TouchableOpacity>
      )}

      <BooksBottomSheet
        books={processedBooks}
        selectedBookId={selectedBookId}
        onBookPress={handleBookPress}
        userLocation={userLocation}
        visible={bottomSheetVisible}
        onClose={() => setBottomSheetVisible(false)}
        notice={sheetNotice}
      />
    </View>
  );
};

export default NearestBooksMapScreen;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  centerContent: {
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.875),
    color: COLORS.textMuted,
  },
  map: {
    ...StyleSheet.absoluteFill,
    width: "100%",
    height: "100%",
  },
  errorContainer: {
    justifyContent: "center",
    alignItems: "center",
    padding: SPACING.xl,
  },
  errorText: {
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.875),
    color: COLORS.text,
    marginTop: SPACING.md,
    marginBottom: SPACING.lg,
    textAlign: "center",
  },
  retryButton: {
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.xl,
    borderRadius: 20,
    backgroundColor: COLORS.primary,
  },
  retryButtonText: {
    fontFamily: FONTS.montserrat.bold,
    fontSize: rem(0.75),
    color: COLORS.white,
  },
  userLocationMarker: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(0, 128, 128, 0.15)",
    justifyContent: "center",
    alignItems: "center",
  },
  headerGradient: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: SPACING.lg,
    zIndex: 10,
  },
  warningBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.red,
    paddingVertical: SPACING.xs,
    paddingHorizontal: SPACING.md,
    borderRadius: 8,
    marginBottom: SPACING.sm,
  },
  warningBannerText: {
    flex: 1,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.6875),
    color: COLORS.white,
  },
  warningBannerAction: {
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    paddingVertical: 2,
    paddingHorizontal: SPACING.sm,
    borderRadius: 4,
    marginLeft: SPACING.sm,
  },
  warningBannerActionText: {
    fontFamily: FONTS.manrope.semibold,
    fontSize: rem(0.625),
    color: COLORS.white,
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: SPACING.md,
  },
  searchContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    marginLeft: SPACING.md,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.15)",
    backgroundColor: COLORS.white,
    paddingHorizontal: SPACING.md,
  },
  searchIcon: {
    marginRight: SPACING.xs,
  },
  searchInput: {
    flex: 1,
    fontSize: rem(0.8125),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.black,
  },
  categoriesRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  filterBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.15)",
    backgroundColor: COLORS.white,
    justifyContent: "center",
    alignItems: "center",
    marginRight: SPACING.sm,
  },
  categoriesScroll: {
    gap: SPACING.xs,
    paddingRight: SPACING.xl,
  },
  categoryChip: {
    paddingVertical: SPACING.xs,
    paddingHorizontal: SPACING.md,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.15)",
    backgroundColor: COLORS.white,
    justifyContent: "center",
    alignItems: "center",
  },
  categoryChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  categoryText: {
    fontFamily: FONTS.montserrat.medium,
    fontSize: rem(0.6875),
    color: COLORS.textMuted,
  },
  categoryTextActive: {
    color: COLORS.white,
    fontFamily: FONTS.montserrat.bold,
  },
  locationButtonContainer: {
    position: "absolute",
    right: SPACING.lg,
    zIndex: 5,
  },
  routeBadge: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.primary,
    paddingVertical: SPACING.xs,
    paddingHorizontal: SPACING.md,
    borderRadius: 20,
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 5,
    zIndex: 10,
  },
  routeBadgeText: {
    fontFamily: FONTS.manrope.semibold,
    fontSize: rem(0.75),
    color: COLORS.white,
  },
  listToggleButton: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.primary,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.xl,
    borderRadius: 24,
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 5,
    zIndex: 10,
  },
  listToggleText: {
    fontFamily: FONTS.montserrat.bold,
    fontSize: rem(0.75),
    color: COLORS.white,
  },
});
