import { isRunningInExpoGo } from "expo";
import Constants, { ExecutionEnvironment } from "expo-constants";

/**
 * True inside the Expo Go app. Since SDK 58 Expo Go reports executionEnvironment "bare",
 * so the old `=== "storeClient"` check alone no longer works; ask expo directly.
 */
export const IS_EXPO_GO: boolean =
  isRunningInExpoGo() ||
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
  Constants.appOwnership === "expo";
