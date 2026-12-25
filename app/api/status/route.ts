import { and, desc, gt, inArray } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/lib/db";
import { checks } from "@/lib/db/schema";
import { buildStatusFeed, monitorMaxAgeMs, statusFeedMonitorKeys } from "@/lib/status-feed";
import { activeStatusIncidentsQuery } from "@/lib/status-feed-query";

export async function GET(request: Request) {
  await connection();
  const version = new URL(request.url).searchParams.get("version") === "2" ? 2 : 1;
  try {
    const db = getDb();
    const columns = { serviceKey: checks.serviceKey, ok: checks.ok, checkedAt: checks.checkedAt };
    const [recent, latest, activeIncidents] = await Promise.all([
      // One read gives a fresh result and the history that confirms it.
      db
        .select(columns)
        .from(checks)
        .where(and(
          inArray(checks.serviceKey, statusFeedMonitorKeys),
          gt(checks.checkedAt, new Date(Date.now() - 2 * monitorMaxAgeMs)),
        ))
        .orderBy(desc(checks.checkedAt), desc(checks.id)),
      // Only used for monitors without a recent check, which are stale.
      db
        .selectDistinctOn([checks.serviceKey], columns)
        .from(checks)
        .where(inArray(checks.serviceKey, statusFeedMonitorKeys))
        .orderBy(checks.serviceKey, desc(checks.checkedAt), desc(checks.id)),
      activeStatusIncidentsQuery(db),
    ]);
    return Response.json(buildStatusFeed([...recent, ...latest], activeIncidents, new Date(), true, version), {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=30, must-revalidate",
      },
    });
  } catch {
    console.error("Failed to load public SAPADA status feed");
    return Response.json(buildStatusFeed([], [], new Date(), false, version), {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
