import { Ionicons } from "@expo/vector-icons";
import Constants, { ExecutionEnvironment } from "expo-constants";
import React, { forwardRef, memo, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import MapView, { Circle, Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";

import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";

type LatLng = { latitude: number; longitude: number };

export interface MapViewHandle {
  centerOnUser: () => void;
  fitToCoordinates: (coords: LatLng[]) => void;
}

interface Props {
  userLocation: LatLng | null;
  /** true when the location really is the phone's GPS (shows the native blue dot). */
  isRealLocation: boolean;
  books: { id: string; latitude: number; longitude: number; price: number }[];
  selectedBookId: string | null;
  onBookPress: (book: any) => void;
  routeCoords?: LatLng[];
  /** Radius of the "nearby" ring around the user, in metres. */
  radiusMeters?: number;
}

// Google Maps on Android needs a dev/production build; Expo Go falls back to the default provider.
const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const PROVIDER = Platform.OS === "android" && !isExpoGo ? PROVIDER_GOOGLE : undefined;

const USER_ZOOM_DELTA = 0.012; // about 1.3 km across: street level

/** Price bubble for one book. Android redraws custom markers only while tracking, so we track briefly. */
const BookPin = memo(function BookPin({
  book,
  selected,
  onPress,
}: {
  book: Props["books"][number];
  selected: boolean;
  onPress: () => void;
}) {
  const [tracks, setTracks] = useState(true);
  useEffect(() => {
    setTracks(true);
    const t = setTimeout(() => setTracks(false), 600);
    return () => clearTimeout(t);
  }, [selected]);

  return (
    <Marker
      coordinate={{ latitude: book.latitude, longitude: book.longitude }}
      anchor={{ x: 0.5, y: 1 }}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={selected ? 10 : 1}
    >
      <View style={styles.pinWrap}>
        <View style={[styles.bubble, selected && styles.bubbleSelected]}>
          <Ionicons name="book" size={11} color={selected ? COLORS.white : COLORS.primary} />
          <Text style={[styles.price, selected && styles.priceSelected]}>₹{Math.round(book.price)}</Text>
        </View>
        <View style={[styles.arrow, selected && styles.arrowSelected]} />
      </View>
    </Marker>
  );
});

const GoogleMapView = forwardRef<MapViewHandle, Props>(function GoogleMapView(
  { userLocation, isRealLocation, books, selectedBookId, onBookPress, routeCoords, radiusMeters = 1000 },
  ref
) {
  const mapRef = useRef<MapView>(null);
  const userRef = useRef(userLocation);
  userRef.current = userLocation;

  useImperativeHandle(ref, () => ({
    centerOnUser: () => {
      const u = userRef.current;
      if (!u) return;
      mapRef.current?.animateToRegion({ ...u, latitudeDelta: USER_ZOOM_DELTA, longitudeDelta: USER_ZOOM_DELTA }, 600);
    },
    fitToCoordinates: (coords) => {
      if (!coords.length) return;
      mapRef.current?.fitToCoordinates(coords, {
        edgePadding: { top: 160, right: 60, bottom: 320, left: 60 },
        animated: true,
      });
    },
  }));

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        provider={PROVIDER}
        style={StyleSheet.absoluteFill}
        initialRegion={
          userLocation
            ? { ...userLocation, latitudeDelta: USER_ZOOM_DELTA, longitudeDelta: USER_ZOOM_DELTA }
            : undefined
        }
        // The native blue dot is the most accurate position the phone has (GPS + Wi-Fi + cell)
        showsUserLocation={isRealLocation}
        showsMyLocationButton={false}
        showsCompass={false}
        toolbarEnabled={false}
        showsPointsOfInterests={false}
        showsBuildings
        rotateEnabled={false}
        pitchEnabled={false}
        moveOnMarkerPress={false}
      >
        {userLocation && (
          <Circle
            center={userLocation}
            radius={radiusMeters}
            strokeColor={COLORS.primary}
            strokeWidth={1.5}
            fillColor="rgba(0,128,128,0.08)"
            lineDashPattern={[6, 8]}
          />
        )}

        {/* Without real GPS we still mark the point the map is centred on */}
        {userLocation && !isRealLocation && (
          <Marker coordinate={userLocation} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false} zIndex={20}>
            <View style={styles.fallbackDot} />
          </Marker>
        )}

        {routeCoords && routeCoords.length > 1 && (
          <Polyline coordinates={routeCoords} strokeColor={COLORS.primary} strokeWidth={4} />
        )}

        {books.map((book) => (
          <BookPin key={book.id} book={book} selected={book.id === selectedBookId} onPress={() => onBookPress(book)} />
        ))}
      </MapView>
    </View>
  );
});

export default memo(GoogleMapView);

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#F4F6F8",
  },
  pinWrap: {
    alignItems: "center",
  },
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: COLORS.white,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
  },
  bubbleSelected: {
    backgroundColor: COLORS.primary,
  },
  price: {
    fontSize: 11,
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.primary,
  },
  priceSelected: {
    color: COLORS.white,
  },
  arrow: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 6,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: COLORS.primary,
  },
  arrowSelected: {
    borderTopColor: COLORS.primary,
  },
  fallbackDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: COLORS.primary,
    borderWidth: 3,
    borderColor: COLORS.white,
  },
});
