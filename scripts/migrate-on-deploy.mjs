// Applies pending Drizzle migrations before `next build` on Vercel production
// builds, so new code never goes live against an older schema. A failed
// migration fails the build and the previous deployment stays live.
// Preview and local builds skip it: previews share one Neon preview branch,
// and an unmerged branch must not change that schema for everyone.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const target = process.env.VERCEL_ENV;
if (target !== "production") {
  console.log(`Skipping database migrations (VERCEL_ENV=${target ?? "unset"}).`);
  process.exit(0);
}

if (!process.env.DATABASE_URL_UNPOOLED && !process.env.DATABASE_URL) {
  console.error("Cannot migrate: DATABASE_URL_UNPOOLED or DATABASE_URL must be set for production builds.");
  process.exit(1);
}

const drizzleKit = fileURLToPath(new URL("../node_modules/drizzle-kit/bin.cjs", import.meta.url));
console.log("Applying pending database migrations…");
const result = spawnSync(process.execPath, [drizzleKit, "migrate"], { stdio: "inherit" });
if (result.error) console.error(result.error);
process.exit(result.status ?? 1);
