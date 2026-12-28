import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import * as SecureStore from "expo-secure-store";

/**
 * Login session: a short-lived access token (1 hour) and a long-lived refresh token
 * (30 days). The server rotates the refresh token on every use, so the old one stops
 * working. That makes three rules essential:
 *
 * 1. Only ONE refresh may run at a time. When the app opens after the access token
 *    expired, several screens fire requests at once; they must all wait for the same
 *    refresh instead of each spending the (single-use) refresh token.
 * 2. Tokens are deleted only when the server says the session is over (401/400 from
 *    the refresh endpoint), never because the phone was offline or the server was slow.
 * 3. When the session really is over, the app must say so and go to the login screen,
 *    not keep showing "logged in" screens whose actions fail.
 */

const ACCESS = "accessToken";
const REFRESH = "refreshToken";
const LOGGED_IN = "@bookmart:is_logged_in";
/** Refresh this long before the access token expires, so requests never carry a dead token. */
const EARLY_SECONDS = 60;

let baseUrl = "";
export function configureSession(apiBaseUrl: string) {
  baseUrl = apiBaseUrl.replace(/\/+$/, "");
}

export const getAccessToken = () => SecureStore.getItemAsync(ACCESS).catch(() => null);
export const getRefreshToken = () => SecureStore.getItemAsync(REFRESH).catch(() => null);

export async function saveTokens(tokens: { access?: string | null; refresh?: string | null }) {
  if (tokens.access) await SecureStore.setItemAsync(ACCESS, tokens.access);
  if (tokens.refresh) await SecureStore.setItemAsync(REFRESH, tokens.refresh);
}

/** Seconds until the token expires (negative when expired); null if it can't be read. */
export function secondsLeft(token: string | null): number | null {
  if (!token) return null;
  try {
    const part = token.split(".")[1];
    const b64 = part
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(part.length / 4) * 4, "=");
    const { exp } = JSON.parse(globalThis.atob(b64));
    return typeof exp === "number" ? exp - Date.now() / 1000 : null;
  } catch {
    return null;
  }
}

export const isExpiringSoon = (token: string | null) => {
  const left = secondsLeft(token);
  return left !== null && left < EARLY_SECONDS;
};

// ── Session ended ─────────────────────────────────────────

type Listener = () => void;
const listeners = new Set<Listener>();
/** Called once when the server ends the session (the root layout sends the user to login). */
export function onSessionExpired(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Remove every trace of the session on this device. */
export async function clearSession() {
  await SecureStore.deleteItemAsync(ACCESS).catch(() => {});
  await SecureStore.deleteItemAsync(REFRESH).catch(() => {});
  await AsyncStorage.removeItem(LOGGED_IN).catch(() => {});
}

let expiredNotified = false;
async function endSession() {
  await clearSession();
  if (expiredNotified) return;
  expiredNotified = true;
  listeners.forEach((l) => l());
}
/** Call after a successful login so a later expiry is reported again. */
export function sessionStarted() {
  expiredNotified = false;
}

// ── Refresh (single flight) ──────────────────────────────

export class SessionExpiredError extends Error {
  constructor() {
    super("Your session has expired. Please log in again.");
    this.name = "SessionExpiredError";
  }
}

let inFlight: Promise<string> | null = null;

/**
 * Get a fresh access token. Every caller during a refresh shares the same request.
 * Throws SessionExpiredError when the server rejects the refresh token (session over),
 * or the original network error when the server couldn't be reached (session kept).
 */
export function refreshSession(): Promise<string> {
  if (!inFlight) {
    inFlight = doRefresh().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function doRefresh(): Promise<string> {
  const refresh = await getRefreshToken();
  if (!refresh) {
    await endSession();
    throw new SessionExpiredError();
  }
  try {
    // Plain axios, not the app client, so this call never triggers the interceptors
    const { data } = await axios.post(`${baseUrl}/auth/refresh/`, { refresh }, { timeout: 15000 });
    if (!data?.access) throw new Error("Refresh response had no access token");
    // Save both before anyone uses them: the old refresh token is now spent
    await saveTokens({ access: data.access, refresh: data.refresh });
    return data.access as string;
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 401 || status === 400) {
      // The server says this refresh token is no good: the session is really over
      await endSession();
      throw new SessionExpiredError();
    }
    // Offline, timeout, 5xx: keep the tokens and let the caller show a network error
    throw error;
  }
}
