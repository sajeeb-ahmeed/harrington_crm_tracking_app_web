import { readFileSync } from "node:fs";

const [profile = process.env.EAS_BUILD_PROFILE ?? "development", platform = process.env.EAS_BUILD_PLATFORM ?? "android"] = process.argv.slice(2);
const easConfig = JSON.parse(readFileSync(new URL("../eas.json", import.meta.url), "utf8"));
const profileEnv = easConfig.build?.[profile]?.env ?? {};
const baseUrl = String(profileEnv.EXPO_PUBLIC_BASE_URL ?? process.env.EXPO_PUBLIC_BASE_URL ?? "").trim();
const errors = [];

if (!baseUrl || !/^https?:\/\/[^/\s]+(?::\d+)?$/i.test(baseUrl)) {
  errors.push("EXPO_PUBLIC_BASE_URL must be a complete reachable origin (no trailing path). ");
}
if (profile !== "development" && !baseUrl.startsWith("https://")) {
  errors.push("Non-development builds require an HTTPS EXPO_PUBLIC_BASE_URL.");
}
if (errors.length) {
  console.error(`Build environment is incomplete for ${profile}/${platform}:`);
  errors.forEach((error) => console.error(`- ${error}`));
  process.exit(1);
}

console.log(`Build environment validated for ${profile}/${platform}: ${baseUrl}`);
