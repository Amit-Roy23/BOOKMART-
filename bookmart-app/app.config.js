// Static settings live in app.json. This file fixes the backend address for
// store builds and refuses to build one that points at a placeholder or a
// local server.
const fs = require("fs");
const path = require("path");

const BAD_URL = /your-project|localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.|^http:\/\//;

// Production builds read the address from .env.production only. A local .env
// (for example one pointing at your PC) must never end up in the Play app.
function productionApiUrl() {
  try {
    const file = fs.readFileSync(path.join(__dirname, ".env.production"), "utf8");
    const match = file.match(/^\s*EXPO_PUBLIC_API_URL\s*=\s*(.*)$/m);
    return match ? match[1].trim().replace(/^["']|["']$/g, "") : "";
  } catch {
    return "";
  }
}

module.exports = ({ config }) => {
  if (process.env.EAS_BUILD_PROFILE !== "production") return config;

  const apiUrl = productionApiUrl();
  if (!apiUrl || BAD_URL.test(apiUrl)) {
    throw new Error(
      `EXPO_PUBLIC_API_URL in .env.production is "${apiUrl || "(not set)"}". Set it to your deployed https URL ` +
        "(for example https://bookmart.vercel.app/api/v1) before making a Play Store build."
    );
  }
  // The app reads extra.apiUrl first, so the bundle cannot pick up another value.
  process.env.EXPO_PUBLIC_API_URL = apiUrl;
  return { ...config, extra: { ...config.extra, apiUrl } };
};
