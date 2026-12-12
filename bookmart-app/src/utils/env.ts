/**
 * Retrieves the API URL from the environment variables.
 * Fallback to the default production API URL if not defined.
 */
export const getApiUrl = (): string => {
  // Set EXPO_PUBLIC_API_URL in bookmart-app/.env, e.g. https://your-project.vercel.app/api/v1
  return process.env.EXPO_PUBLIC_API_URL || "http://localhost:3000/api/v1";
};
