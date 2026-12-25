import * as Location from "expo-location";
import { useEffect, useState } from "react";

export type LatLng = { latitude: number; longitude: number };

/**
 * The phone's real position, as precise as it can get:
 * 1. a recent cached fix (under 2 min old, within 100 m) shows instantly,
 * 2. then a fresh high-accuracy GPS fix replaces it,
 * 3. then live updates every ~15 m while the screen is open.
 * Falls back to an older fix, and only then to `fallback`, flagged with isFallback.
 */
export function usePreciseLocation(fallback: LatLng) {
  const [location, setLocation] = useState<LatLng | null>(null);
  const [isFallback, setIsFallback] = useState(false);

  useEffect(() => {
    let alive = true;
    let watch: Location.LocationSubscription | null = null;
    const apply = (c: LatLng) => {
      if (!alive) return;
      setLocation({ latitude: c.latitude, longitude: c.longitude });
      setIsFallback(false);
    };
    const useFallback = () => {
      if (!alive) return;
      setLocation(fallback);
      setIsFallback(true);
    };

    (async () => {
      try {
        if (!(await Location.hasServicesEnabledAsync())) return useFallback();
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted") return useFallback();

        const recent = await Location.getLastKnownPositionAsync({ maxAge: 120000, requiredAccuracy: 100 }).catch(
          () => null
        );
        if (recent?.coords) apply(recent.coords);

        const fresh = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 15000)),
        ]);
        if (fresh?.coords) apply(fresh.coords);
        else if (!recent) {
          const old = await Location.getLastKnownPositionAsync({}).catch(() => null);
          if (old?.coords) apply(old.coords);
          else useFallback();
        }

        if (!alive) return;
        watch = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, distanceInterval: 15, timeInterval: 5000 },
          (pos) => apply(pos.coords)
        ).catch(() => null);
        if (!alive) watch?.remove();
      } catch {
        useFallback();
      }
    })();

    return () => {
      alive = false;
      watch?.remove();
    };
  }, []);

  return { location, isFallback };
}
