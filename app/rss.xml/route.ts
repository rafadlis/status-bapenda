import { desc, eq, sql, type SQL } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/lib/db";
import { incidents, incidentUpdates } from "@/lib/db/schema";
import { stateLabel } from "@/lib/incident";
import { allServicesKey, incidentServiceLabel } from "@/lib/incident-service";
import { parseSubscriptionKeys, subscriptionIncidentScopes, subscriptionLabels } from "@/lib/subscriptions";

function escapeXml(value: string) { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character] ?? character); }

function incidentSubscriptionFilter(keys: string[]) {
  const { wholeServiceKeys, componentScopes } = subscriptionIncidentScopes(keys);
  const list = (values: string[]) => sql.join(values.map((value) => sql`${value}`), sql`, `);
  const conditions: SQL[] = [sql`${incidents.serviceKey} = ${allServicesKey}`];
  if (wholeServiceKeys.length) conditions.push(sql`${incidents.serviceKey} IN (${list(wholeServiceKeys)})`);
  for (const scope of componentScopes) {
    conditions.push(sql`(${incidents.serviceKey} = ${scope.serviceKey} AND (
      ${incidents.affectedComponentKeys} IS NULL OR jsonb_array_length(${incidents.affectedComponentKeys}) = 0
      OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(${incidents.affectedComponentKeys}) AS affected(component_key)
        WHERE affected.component_key IN (${list(scope.componentKeys)}))))`);
  }
  return sql`(${sql.join(conditions, sql` OR `)})`;
}

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const keys = parseSubscriptionKeys(url.searchParams.getAll("component"), "feed");
  if (keys === undefined) {
    return new Response("Komponen tidak dikenal. Buat tautan baru di /subscribe.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const db = getDb();
  const updates = await db.select({ update: incidentUpdates, incident: incidents }).from(incidentUpdates).innerJoin(incidents, eq(incidentUpdates.incidentId, incidents.id))
    .where(keys ? incidentSubscriptionFilter(keys) : undefined)
    .orderBy(desc(incidentUpdates.createdAt)).limit(30);
  const origin = url.origin;
  const scope = keys ? ` — ${subscriptionLabels(keys, "feed").join(", ")}` : "";
  const items = updates.map(({ update, incident }) => `<item><title>${escapeXml(`${incidentServiceLabel(incident.serviceKey)}: ${incident.title} — ${stateLabel(update.state)}`)}</title><link>${origin}/incidents/${incident.id}</link><guid isPermaLink="false">bapenda-update-${update.id}</guid><pubDate>${update.createdAt.toUTCString()}</pubDate><description>${escapeXml(update.message)}</description></item>`).join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${escapeXml(`Status Layanan Bapenda Garut${scope}`)}</title><link>${origin}</link><description>Pembaruan resmi layanan Bapenda Kabupaten Garut</description><language>id</language>${items}</channel></rss>`;
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=60" } });
}
