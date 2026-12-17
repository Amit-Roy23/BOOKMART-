// Static settings live in app.json. This file only adds a safety check so a
// Play Store build can never ship pointing at a placeholder or local server.
const fs = require("fs");
const path = require("path");

function productionApiUrl() {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL.trim();
  try {
    const file = fs.readFileSync(path.join(__dirname, ".env.production"), "utf8");
    const match = file.match(/^EXPO_PUBLIC_API_URL=(.*)$/m);
    return match ? match[1].trim() : "";
  } catch {
    return "";
  }
}

module.exports = ({ config }) => {
  if (process.env.EAS_BUILD_PROFILE === "production") {
    const url = productionApiUrl();
    const bad = !/^https:\/\//.test(url) || /your-project|localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\./.test(url);
    if (bad) {
      throw new Error(
        `EXPO_PUBLIC_API_URL is "${url || "(not set)"}". Set it in .env.production to your deployed https URL ` +
          "(for example https://bookmart.vercel.app/api/v1) before making a Play Store build."
      );
    }
  }
  return config;
};
