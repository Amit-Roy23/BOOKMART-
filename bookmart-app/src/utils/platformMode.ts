import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";

/**
 * Bookmart has two sides:
 *  - C2C "Marketplace": students buy and sell used books with each other.
 *  - B2C "Store": Bookmart sells new books directly, with checkout, payment and delivery.
 * The last side the user chose is remembered and opened on the next launch.
 */
export type PlatformMode = "C2C" | "B2C";

const KEY = "@bookmart:platform_mode";

export const MODE_HOME: Record<PlatformMode, "/(tabs)/home" | "/(store)/shop"> = {
  C2C: "/(tabs)/home",
  B2C: "/(store)/shop",
};

export async function getPlatformMode(): Promise<PlatformMode> {
  try {
    const value = await AsyncStorage.getItem(KEY);
    return value === "B2C" ? "B2C" : "C2C";
  } catch {
    return "C2C";
  }
}

export async function setPlatformMode(mode: PlatformMode): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, mode);
  } catch {
    // Not critical: the app just opens the marketplace next time.
  }
}

/** Open the home screen of the side the user last used. */
export async function goToHome(): Promise<void> {
  router.replace(MODE_HOME[await getPlatformMode()]);
}

/** Switch sides and open that side's home screen. */
export async function switchPlatformMode(mode: PlatformMode): Promise<void> {
  await setPlatformMode(mode);
  router.replace(MODE_HOME[mode]);
}
