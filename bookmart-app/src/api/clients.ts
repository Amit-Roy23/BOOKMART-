import axios, { type InternalAxiosRequestConfig } from "axios";
import { getApiUrl } from "@/utils/env";
import {
  SessionExpiredError,
  configureSession,
  getAccessToken,
  getRefreshToken,
  isExpiringSoon,
  refreshSession,
} from "./session";

const API_BASE_URL = getApiUrl();
configureSession(API_BASE_URL);

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
  },
});

type Config = InternalAxiosRequestConfig & { _retry?: boolean; _sentToken?: string | null };

// Calls that don't use a login session: never refresh around them
const isAuthCall = (url?: string) =>
  /\/(auth\/(refresh|login|register|forgot-password|social-login)|otp\/)/.test(url ?? "");

// Request: attach a valid access token (refreshed first if it is about to expire)
api.interceptors.request.use(async (config: Config) => {
  // Normalize URL to avoid double /api/v1 prefix if callers supply full relative paths
  if (config.url) {
    if (config.url.startsWith("/api/v1/")) config.url = config.url.replace(/^\/api\/v1/, "");
    else if (config.url.startsWith("api/v1/")) config.url = config.url.replace(/^api\/v1/, "");
  }

  let token = await getAccessToken();
  // Refresh before sending instead of failing with 401 first. This matters most for
  // uploads (listing a book): the photos are not sent twice.
  if (token && isExpiringSoon(token) && !isAuthCall(config.url) && (await getRefreshToken())) {
    try {
      token = await refreshSession();
    } catch (error) {
      if (error instanceof SessionExpiredError) token = null;
      // Offline: send with the old token; the response handler deals with a 401
    }
  }
  if (token) config.headers.Authorization = `Bearer ${token}`;
  config._sentToken = token;
  return config;
});

// Response: on 401, refresh once (shared by every request that failed) and retry
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config as Config | undefined;
    if (error.response?.status !== 401 || !original || original._retry || isAuthCall(original.url)) {
      return Promise.reject(error);
    }
    // Requests made without a token (public screens) are not a session problem
    if (!original._sentToken) return Promise.reject(error);
    original._retry = true;

    try {
      // Another request may have refreshed while this one was in the air: just retry
      const current = await getAccessToken();
      const token = current && current !== original._sentToken ? current : await refreshSession();
      original.headers.Authorization = `Bearer ${token}`;
      original._sentToken = token;
      return api(original);
    } catch (refreshError) {
      // Session over: the app is already being sent to the login screen (see session.ts).
      // Offline: return the network error so the screen can say so; tokens are kept.
      return Promise.reject(refreshError instanceof SessionExpiredError ? refreshError : error);
    }
  }
);
