import { components, getComponent, getServiceComponents, legacyPaymentComponent, legacyQrisComponent, paymentComponentKeys } from "./components";
import { incidentStartedAt } from "./incident";
import { incidentAffectsMonitoring } from "./incident-components";
import { allServicesKey, incidentAffectsService } from "./incident-service";
import { getService } from "./services";
import type { ServiceStatus, StatusData } from "./status";

export type BannerTone = "operational" | "partial" | "outage" | "maintenance" | "unknown";
type Incident = StatusData["incidents"][number];

export type BannerIncident = {
  id: number;
  title: string;
  kind: string;
  state: string;
  startedAt: Date;
  /** The automatic title was never edited, so it adds nothing to the headline. */
  generatedTitle: boolean;
  affected: string[];
};

export type StatusBanner = {
  tone: BannerTone;
  headline: string;
  /** Names of the affected parts, only when the headline gives a count. */
  affected: string[];
  notes: string[];
  incidents: BannerIncident[];
  /** Set when monitoring sees a failure that no public incident report covers yet. */
  unreported: string | null;
  checkedAt: Date | null;
};

type ComponentKey = (typeof components)[number]["key"];

// Names a taxpayer recognizes. Monitoring rows and admin forms keep the technical names in lib/components.ts.
const publicNames: Record<ComponentKey, { name: string; paymentMethod?: string }> = {
  "sapada-tte": { name: "Tanda tangan elektronik" },
  "sapada-storage": { name: "Penyimpanan berkas" },
  "sapada-qris-generate": { name: "Pembayaran QRIS", paymentMethod: "QRIS" },
  "sapada-qris-check": { name: "Pengecekan status QRIS" },
  "sapada-va-bjb": { name: "Pembayaran Virtual Account BJB", paymentMethod: "Virtual Account BJB" },
  "sapada-kode-bayar": { name: "Pembayaran Kode Bayar", paymentMethod: "Kode Bayar" },
  "sapada-atr-bpn": { name: "Koneksi data ATR/BPN" },
  "simpul-pad-login": { name: "Login" },
  "simpul-pad-qris": { name: "Pembayaran QRIS", paymentMethod: "QRIS" },
  "simpul-pad-va": { name: "Pembayaran Virtual Account BJB", paymentMethod: "Virtual Account BJB" },
  "simpul-pad-api": { name: "Akses data tagihan" },
};

/** One affected thing: every service, one whole service, its website, or one component. */
type Part = {
  id: string;
  scope: "all" | "service" | "site" | "component";
  serviceKey: string;
  serviceName: string;
  name: string;
  payment: boolean;
};

const allParts: Part = { id: allServicesKey, scope: "all", serviceKey: allServicesKey, serviceName: "Semua layanan", name: "Semua layanan", payment: false };

function servicePart(serviceKey: string): Part[] {
  const service = getService(serviceKey);
  if (!service) return [];
  // A service without components is monitored through its website only.
  if (!getServiceComponents(serviceKey).length) return monitorPart(serviceKey);
  return [{ id: `service:${serviceKey}`, scope: "service", serviceKey, serviceName: service.name, name: service.name, payment: false }];
}

function monitorPart(key: string): Part[] {
  const service = getService(key);
  if (service) return [{ id: key, scope: "site", serviceKey: key, serviceName: service.name, name: `Situs ${service.name}`, payment: false }];
  const component = getComponent(key === legacyQrisComponent.key ? "sapada-qris-generate" : key);
  if (!component) return [];
  const label = component.key === legacyPaymentComponent.key || component.key === legacyQrisComponent.key
    ? { name: "Pembayaran", paymentMethod: "Pembayaran" } : publicNames[component.key];
  return [{ id: component.key, scope: "component", serviceKey: component.parentKey, serviceName: getService(component.parentKey)?.name ?? "layanan",
    name: label.name, payment: Boolean(label.paymentMethod) }];
}

function incidentParts(incident: Incident): Part[] {
  if (incident.serviceKey === allServicesKey) return [allParts];
  const keys = incident.affectedComponentKeys;
  if (!getServiceComponents(incident.serviceKey).length || !keys?.length) return servicePart(incident.serviceKey);
  const parts = keys.flatMap(monitorPart);
  return parts.length ? parts : servicePart(incident.serviceKey);
}

/** Same coverage as automatic incident publication, including legacy combined payment reports. */
function incidentCovers(incident: Incident, key: string) {
  const serviceKey = getComponent(key)?.parentKey ?? key;
  if (!incidentAffectsService(incident.serviceKey, serviceKey)) return false;
  const keys = incident.affectedComponentKeys;
  if (incident.serviceKey === allServicesKey || !getServiceComponents(serviceKey).length || !keys?.length) return true;
  return keys.includes(key)
    || (key === "sapada-qris-generate" && keys.includes(legacyQrisComponent.key))
    || ((paymentComponentKeys as readonly string[]).includes(key) && keys.includes(legacyPaymentComponent.key));
}

/** Removes duplicates and parts already described by a broader one. */
function mergeParts(parts: Part[]) {
  const unique = [...new Map(parts.map((part) => [part.id, part])).values()];
  if (unique.some((part) => part.scope === "all")) return [allParts];
  const wholeServices = new Set(unique.filter((part) => part.scope === "service").map((part) => part.serviceKey));
  const allSapadaPayments = unique.some((part) => part.id === legacyPaymentComponent.key);
  return unique.filter((part) => part.scope === "service" || (!wholeServices.has(part.serviceKey)
    && !(allSapadaPayments && (paymentComponentKeys as readonly string[]).includes(part.id))));
}

function partLabel(part: Part, withService: boolean) {
  return part.scope === "component" && withService ? `${part.name} di ${part.serviceName}` : part.name;
}

function partLabels(parts: Part[]) {
  const severalServices = new Set(parts.map((part) => part.serviceKey)).size > 1;
  return parts.map((part) => partLabel(part, severalServices));
}

function subject(parts: Part[]) {
  if (parts.length === 1) return partLabel(parts[0], true);
  const serviceCount = new Set(parts.map((part) => part.serviceKey)).size;
  if (serviceCount === 1) {
    return parts.every((part) => part.payment) ? `${parts.length} metode pembayaran di ${parts[0].serviceName}`
      : `${parts.length} bagian ${parts[0].serviceName}`;
  }
  return parts.every((part) => part.scope !== "component") ? `${parts.length} layanan`
    : `${parts.length} bagian di ${serviceCount} layanan`;
}

const listFormat = new Intl.ListFormat("id", { style: "long", type: "conjunction" });

function nameList(names: string[], fallback: string) {
  return names.length <= 3 ? listFormat.format(names) : fallback;
}

/**
 * Other payment methods are only called working when their own latest check is fresh and healthy, the
 * service's website is too, and no unresolved report covers either.
 */
function workingPaymentNotes(parts: Part[], monitors: ServiceStatus[], active: Incident[]) {
  const works = (key: string) => monitors.some((monitor) => monitor.service.key === key && monitor.state === "operational")
    && !active.some((incident) => incidentCovers(incident, key));
  const affectedIds = new Set(parts.map((part) => part.id));
  const severalServices = new Set(parts.map((part) => part.serviceKey)).size > 1;
  const serviceKeys = new Set(parts.filter((part) => part.payment).map((part) => part.serviceKey));
  return [...serviceKeys].flatMap((serviceKey) => {
    if (!works(serviceKey)) return [];
    const methods = getServiceComponents(serviceKey).flatMap((component) => {
      const method = publicNames[component.key].paymentMethod;
      return method && !affectedIds.has(component.key) && works(component.key) ? [method] : [];
    });
    if (!methods.length) return [];
    return [`${parts.every((part) => part.payment) ? "Metode lain" : "Metode pembayaran lain"}${severalServices ? ` di ${getService(serviceKey)?.name}` : ""} yang masih berfungsi: ${listFormat.format(methods)}.`];
  });
}

function impactNote(tone: BannerTone, parts: Part[]) {
  if (tone === "maintenance") return "Layanan mungkin tidak dapat digunakan sampai pemeliharaan selesai.";
  if (tone === "outage") return "Layanan mungkin tidak dapat dibuka atau digunakan. Silakan coba lagi nanti.";
  return parts.every((part) => part.payment) ? "Pembayaran mungkin gagal diproses. Silakan coba lagi nanti."
    : "Sebagian fungsi mungkin tidak dapat digunakan. Silakan coba lagi nanti.";
}

function incidentRank(incident: Incident) {
  return incident.kind !== "maintenance" ? 0 : incident.state === "in_progress" ? 1 : 2;
}

export function buildStatusBanner(data: Pick<StatusData, "services" | "components" | "incidents" | "dataError">): StatusBanner {
  // Service rows with components are rollups; their own website is listed with the components.
  const monitors = [...data.services.filter((service) => !service.isOverall), ...data.components].filter((monitor) => monitor.state !== "skipped");
  const active = data.incidents.filter((incident) => incident.state !== "resolved");
  const reported = active.filter(incidentAffectsMonitoring);
  const disruptions = reported.filter((incident) => incident.kind !== "maintenance");
  const ongoingMaintenance = reported.filter((incident) => incident.kind === "maintenance" && incident.state === "in_progress");

  const covered = (incidents: Incident[], monitor: ServiceStatus) => incidents.some((incident) => incidentCovers(incident, monitor.service.key));
  // Failing checks are expected while the same part is under maintenance.
  const failed = monitors.filter((monitor) => monitor.state === "degraded" && !covered(ongoingMaintenance, monitor));
  const unknown = monitors.filter((monitor) => monitor.state === "unknown" && !covered([...disruptions, ...ongoingMaintenance], monitor));

  const brokenParts = mergeParts([...disruptions.flatMap(incidentParts), ...failed.flatMap((monitor) => monitorPart(monitor.service.key))]);
  const parts = brokenParts.length ? brokenParts : mergeParts(ongoingMaintenance.flatMap(incidentParts));
  const tone: BannerTone = brokenParts.length ? brokenParts.some((part) => part.scope !== "component") ? "outage" : "partial"
    : parts.length ? "maintenance"
      : data.dataError || unknown.length ? "unknown" : "operational";

  const result = {
    tone,
    affected: parts.length > 1 ? partLabels(parts) : [],
    incidents: [...reported].sort((a, b) => incidentRank(a) - incidentRank(b)).map((incident): BannerIncident => ({
      id: incident.id,
      title: incident.title,
      kind: incident.kind,
      state: incident.state,
      startedAt: incidentStartedAt(incident),
      generatedTitle: incident.automatic && incident.titleReviewRequired,
      affected: incidentAffectedNames(incident),
    })),
    unreported: unreportedNote(failed.filter((monitor) => !covered(disruptions, monitor)), disruptions.length > 0),
    checkedAt: monitors.reduce<Date | null>((latest, { latest: check }) => check && (!latest || check.checkedAt > latest) ? check.checkedAt : latest, null),
  };

  if (tone === "operational") {
    return { ...result, headline: "Semua layanan beroperasi", notes: ["Tidak ada gangguan yang diketahui pada layanan dan integrasi yang dipantau."] };
  }
  const unknownNames = unknown.flatMap((monitor) => monitorPart(monitor.service.key)).map((part) => partLabel(part, true));
  if (tone === "unknown") {
    return { ...result, headline: "Status belum dapat dipastikan", notes: [data.dataError
      ? "Data pemeriksaan belum dapat dimuat. Muat ulang halaman beberapa saat lagi."
      : `Belum ada hasil pemeriksaan terbaru untuk ${nameList(unknownNames, "beberapa layanan atau integrasi")}.`] };
  }

  const working = workingPaymentNotes(parts, monitors, active);
  const notes = working.length ? working : [impactNote(tone, parts)];
  // A broad report hides its components from the headline, so name the ones that actually fail.
  const hiddenFailures = failed.flatMap((monitor) => monitorPart(monitor.service.key)).filter((part) => !parts.some((shown) => shown.id === part.id));
  if (hiddenFailures.length) notes.push(`Pemeriksaan terakhir gagal pada ${nameList(hiddenFailures.map((part) => partLabel(part, true)), `${hiddenFailures.length} bagian`)}.`);
  if (unknown.length) notes.push(`Belum ada hasil pemeriksaan terbaru untuk ${nameList(unknownNames, `${unknown.length} bagian lain`)}.`);
  return { ...result, headline: `${subject(parts)} ${tone === "maintenance" ? "sedang dalam pemeliharaan" : "terganggu"}`, notes };
}

function unreportedNote(failed: ServiceStatus[], otherReports: boolean) {
  if (!failed.length) return null;
  if (!otherReports) return "Terdeteksi otomatis, belum ada laporan.";
  const names = failed.flatMap((monitor) => monitorPart(monitor.service.key)).map((part) => partLabel(part, true));
  return `Terdeteksi otomatis, belum ada laporan: ${nameList(names, `${names.length} bagian`)}.`;
}

function incidentAffectedNames(incident: Incident) {
  return mergeParts(incidentParts(incident)).map((part) => partLabel(part, true));
}
