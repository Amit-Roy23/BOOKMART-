import Constants from "expo-constants";

/**
 * Retrieves the API URL from the environment variables.
 * Fallback to the default production API URL if not defined.
 */
export const getApiUrl = (): string => {
  // Set EXPO_PUBLIC_API_URL in bookmart-app/.env(.development), e.g.
  //   http://<your-PC-LAN-IP>:3000/api/v1          (bookmart-web running with `npm run dev`)
  //   https://your-project.vercel.app/api/v1       (deployed)
  // Store builds carry a fixed, checked address in extra.apiUrl (see app.config.js).
  const fixed = Constants.expoConfig?.extra?.apiUrl as string | undefined;
  const url = (fixed || process.env.EXPO_PUBLIC_API_URL || "http://localhost:3000/api/v1").trim().replace(/\/+$/, "");
  // Port 8000 was the old Django backend, which is no longer used: the API now runs inside
  // bookmart-web on port 3000. Rewrite a leftover value instead of talking to the wrong server.
  return url.replace(/^(http:\/\/[^/:]+):8000(\/|$)/, "$1:3000$2");
};
