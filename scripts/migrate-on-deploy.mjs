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

const { DATABASE_URL: runtimeUrl, DATABASE_URL_UNPOOLED: migrationUrl } = process.env;
if (!migrationUrl && !runtimeUrl) {
  console.error("Cannot migrate: DATABASE_URL_UNPOOLED or DATABASE_URL must be set for production builds.");
  process.exit(1);
}

// drizzle.config.ts prefers DATABASE_URL_UNPOOLED. Migrating it only proves the
// app is ready if it reaches the same Neon endpoint and database as the
// DATABASE_URL the app serves from. Neon's pooled host adds "-pooler" to the
// endpoint ID, so compare the endpoint without it. Never log either URL.
if (migrationUrl && runtimeUrl) {
  const target = (url) => {
    const { hostname, pathname } = new URL(url);
    const [endpoint, ...domain] = hostname.split(".");
    return [endpoint.replace(/-pooler$/, ""), ...domain].join(".") + pathname;
  };
  let same;
  try {
    same = target(migrationUrl) === target(runtimeUrl);
  } catch {
    console.error("Cannot migrate: DATABASE_URL or DATABASE_URL_UNPOOLED is not a valid URL.");
    process.exit(1);
  }
  if (!same) {
    console.error("Cannot migrate: DATABASE_URL_UNPOOLED and DATABASE_URL point to different Neon endpoints or databases.");
    process.exit(1);
  }
}

const drizzleKit = fileURLToPath(new URL("../node_modules/drizzle-kit/bin.cjs", import.meta.url));
console.log("Applying pending database migrations…");
const result = spawnSync(process.execPath, [drizzleKit, "migrate"], { stdio: "inherit" });
if (result.error) console.error(result.error);
process.exit(result.status ?? 1);
