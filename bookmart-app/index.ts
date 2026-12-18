// App entry point. It installs a crash catcher first, then starts expo-router.
//
// In a release build a JavaScript error normally closes the app instantly with
// no explanation. Instead, show what went wrong so it can be reported, and keep
// the app open. In development the usual red error screen is kept.
import { Alert } from "react-native";

type ErrorHandler = (error: unknown, isFatal?: boolean) => void;
const errorUtils = (
  globalThis as unknown as {
    ErrorUtils?: { getGlobalHandler(): ErrorHandler; setGlobalHandler(h: ErrorHandler): void };
  }
).ErrorUtils;

if (errorUtils && !__DEV__) {
  const defaultHandler = errorUtils.getGlobalHandler();
  let shown = false;
  errorUtils.setGlobalHandler((error, isFatal) => {
    if (!isFatal) return defaultHandler(error, isFatal);
    if (shown) return;
    shown = true;
    const e = error instanceof Error ? error : new Error(String(error));
    const stack = (e.stack ?? "").split("\n").slice(0, 8).join("\n");
    try {
      Alert.alert(
        "Bookmart stopped working",
        `Please send a screenshot of this to support.\n\n${e.name}: ${e.message}\n\n${stack}`,
        [{ text: "OK" }]
      );
    } catch {
      defaultHandler(error, isFatal);
    }
  });
}

// Loaded after the handler so errors while the app starts are caught too.
// eslint-disable-next-line @typescript-eslint/no-require-imports
require("expo-router/entry");
