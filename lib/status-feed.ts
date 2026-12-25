import { sapadaComponents as components, legacyPaymentComponent, legacyQrisComponent, monitoredPaymentComponentKeys, paymentComponentKeys, skippedComponentKeys } from "./components";
import { isIncidentKind, isValidIncidentState } from "./incident";

const monitorKeys = ["sapada", ...components.map((item) => item.key)];
type PublicCheck = { serviceKey: string; ok: boolean; checkedAt: Date };
type PublicIncident = {
  id: number;
  title: string;
  message: string;
  kind: string;
  state: string;
  updatedAt: Date;
  affectedComponentKeys: string[] | null;
};

export const monitorMaxAgeMs = 20 * 60_000;
// Two schedulers can check within seconds of each other; that is one sample.
const confirmationGapMs = 60_000;

/** One failed request can fail every integration, so a failure needs a second failed check. */
function isConfirmedFailure(latest: PublicCheck, checks: PublicCheck[]) {
  const earlier = checks
    .filter((item) => item.serviceKey === latest.serviceKey && item.checkedAt < latest.checkedAt)
    .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime());
  const recovery = earlier.findIndex((item) => item.ok);
  return earlier.slice(0, recovery === -1 ? undefined : recovery).some((item) => {
    const gap = latest.checkedAt.getTime() - item.checkedAt.getTime();
    return gap >= confirmationGapMs && gap < monitorMaxAgeMs;
  });
}

/** Each monitor's latest check must come first in `checks`; earlier ones confirm it.
 * Explicit public fields only. Provider details and recipient data stay private. */
export function buildStatusFeed(
  checks: PublicCheck[],
  incidents: PublicIncident[],
  now = new Date(),
  available = true,
  version: 1 | 2 = 1,
) {
  const monitors = monitorKeys.map((key) => {
    if (skippedComponentKeys.includes(key)) return { key, state: "skipped", checkedAt: null };
    const latest = available
      ? checks.find((item) => item.serviceKey === key)
      : undefined;
    const age = latest ? now.getTime() - latest.checkedAt.getTime() : Infinity;
    const fresh = age >= -60_000 && age < monitorMaxAgeMs;
    return {
      key,
      state: !fresh ? "unknown" : latest?.ok ? "operational" : "degraded",
      checkedAt: latest?.checkedAt.toISOString() ?? null,
      ...(fresh && latest && !latest.ok ? { confirmed: isConfirmedFailure(latest, checks) } : {}),
    };
  });
  const state = monitors.some((item) => item.state === "degraded")
    ? "degraded"
    : monitors.some((item) => item.state === "unknown")
      ? "unknown"
      : "operational";
  // SAPADA's version 1 reader requires exactly five keys. Aggregate only here;
  // the status page, stored checks and automation use the independent monitors.
  const payments = monitors.filter((item) => (monitoredPaymentComponentKeys as readonly string[]).includes(item.key));
  const paymentDates = payments.flatMap((item) => item.checkedAt ? [item.checkedAt] : []);
  const failedDates = payments.flatMap((item) => item.state === "degraded" && item.checkedAt ? [item.checkedAt] : []);
  const failedPayments = payments.filter((item) => item.state === "degraded");
  const payment = {
    key: legacyPaymentComponent.key,
    state: payments.some((item) => item.state === "degraded") ? "degraded"
      : payments.some((item) => item.state === "unknown") ? "unknown" : "operational",
    checkedAt: failedDates.length ? failedDates.sort()[0]
      : paymentDates.length === payments.length ? paymentDates.sort()[0] : null,
    ...(failedPayments.length ? { confirmed: failedPayments.some((item) => "confirmed" in item && item.confirmed) } : {}),
  };
  const publicMonitors = [monitors[0], monitors[1], monitors[2], payment, monitors[7]];
  const activeMonitors = monitors.filter((item) => item.state !== "skipped");
  const dates = activeMonitors.flatMap((item) =>
    item.checkedAt ? [item.checkedAt] : [],
  );
  return {
    version,
    available,
    generatedAt: now.toISOString(),
    service: {
      state,
      checkedAt: dates.length === activeMonitors.length ? dates.sort()[0] : null,
    },
    components: publicMonitors,
    paymentMethods: version === 2
      ? monitors.filter((item) => (paymentComponentKeys as readonly string[]).includes(item.key))
      : payments.map((item) => ({ ...item, key: item.key === "sapada-qris-generate" ? legacyQrisComponent.key : item.key })),
    incidents: available
      ? incidents
          .filter(
            (item) =>
              item.state !== "resolved" &&
              (version === 2 || !item.affectedComponentKeys?.length || !item.affectedComponentKeys.every((key) => skippedComponentKeys.includes(key))) &&
              isIncidentKind(item.kind) &&
              isValidIncidentState(item.kind, item.state),
          )
          .map((item) => ({
            id: item.id,
            title: item.title,
            message: item.message,
            kind: item.kind,
            state: item.state,
            updatedAt: item.updatedAt.toISOString(),
            affectedComponentKeys: item.affectedComponentKeys === null ? null
              : [...new Set(item.affectedComponentKeys.filter((key) => version === 2 || !skippedComponentKeys.includes(key)).map((key) =>
                key === legacyQrisComponent.key || (paymentComponentKeys as readonly string[]).includes(key) ? legacyPaymentComponent.key : key))],
            // A broad payment or whole-service incident must keep its broad scope.
            affectedPaymentMethodKeys: item.affectedComponentKeys === null ||
              item.affectedComponentKeys.includes(legacyPaymentComponent.key) ? null
              : [...new Set(item.affectedComponentKeys.filter((key) =>
                key === legacyQrisComponent.key || (paymentComponentKeys as readonly string[]).includes(key))
                .map((key) => version === 1 && key === "sapada-qris-generate" ? legacyQrisComponent.key : key)
                .filter((key) => version === 2 || !skippedComponentKeys.includes(key)))],
          }))
      : [],
  };
}

export const statusFeedMonitorKeys = monitorKeys;
