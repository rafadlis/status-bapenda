import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusBanner } from "../components/status-banner";
import { components, getServiceComponents, skippedComponentKeys } from "./components";
import { services } from "./services";
import type { PublicStatus, ServiceStatus, StatusData } from "./status";
import { buildStatusBanner } from "./status-banner";
import { rollupServiceStatus } from "./status-rollup";

const now = new Date("2026-12-25T02:12:00Z");
const checkedAt = new Date("2026-12-25T02:10:08Z");
const startedAt = new Date("2026-12-23T13:05:00Z");
type Incident = StatusData["incidents"][number];

/** Every monitor is healthy unless its key is listed with another state. */
function status(states: Record<string, PublicStatus> = {}, incidents: Incident[] = [], dataError = false) {
  const monitor = (service: ServiceStatus["service"]): ServiceStatus => {
    const state = skippedComponentKeys.includes(service.key) ? "skipped" : states[service.key] ?? "operational";
    return { service, state, history: [], uptime: null, latest: state === "skipped" ? null
      : { id: 1, serviceKey: service.key, checkedAt, ok: state !== "degraded", statusCode: null, latencyMs: null, error: null } };
  };
  const children = (key: string) => components.filter((component) => component.parentKey === key).map(monitor);
  return {
    services: services.map((service) => getServiceComponents(service.key).length ? rollupServiceStatus(monitor(service), children(service.key), []) : monitor(service)),
    components: services.flatMap((service) => getServiceComponents(service.key).length ? [monitor(service), ...children(service.key)] : []),
    incidents,
    dataError,
  };
}

function incident(values: Partial<Incident> = {}): Incident {
  return { id: 81, serviceKey: "sapada", affectedComponentKeys: ["sapada-qris-generate"], title: "Gangguan terdeteksi pada SAPADA", message: "",
    kind: "incident", state: "investigating", createdAt: startedAt, updatedAt: startedAt, resolvedAt: null, automatic: true, titleReviewRequired: true, updates: [], ...values };
}

const maintenance = (values: Partial<Incident> = {}) => incident({ id: 90, kind: "maintenance", state: "in_progress", title: "Pemeliharaan basis data",
  automatic: false, titleReviewRequired: false, ...values });
const render = (data: ReturnType<typeof status>) => renderToStaticMarkup(<StatusBanner banner={buildStatusBanner(data)} now={now} />);

describe("status banner", () => {
  test("names the failing payment method, its start, stage and last check", () => {
    const data = status({ "sapada-qris-generate": "degraded" }, [incident()]);
    const banner = buildStatusBanner(data);
    assert.equal(banner.tone, "partial");
    assert.equal(banner.headline, "Pembayaran QRIS di SAPADA terganggu");
    assert.deepEqual(banner.affected, []);
    assert.deepEqual(banner.notes, ["Metode pembayaran lain yang masih berfungsi: Virtual Account BJB dan Kode Bayar."]);
    const html = render(data);
    assert.match(html, /Sedang diselidiki<\/strong> · Mulai <time[^>]*>23 Des, 20\.05 WIB/);
    assert.match(html, /Diperiksa <time[^>]*>25 Des, 09\.10 WIB/);
    assert.match(html, /href="\/incidents\/81"/);
    assert.doesNotMatch(html, /Generate QRIS/);
  });

  test("calls another payment method working only when it is fresh, healthy and unreported", () => {
    const notes = (states: Record<string, PublicStatus>, incidents = [incident()]) =>
      buildStatusBanner(status({ "sapada-qris-generate": "degraded", ...states }, incidents)).notes.join(" ");
    assert.match(notes({ "sapada-va-bjb": "unknown" }), /berfungsi: Kode Bayar\./);
    assert.match(notes({}, [incident(), maintenance({ affectedComponentKeys: ["sapada-va-bjb"], state: "scheduled" })]), /berfungsi: Kode Bayar\./);
    assert.doesNotMatch(notes({ "sapada-va-bjb": "unknown", "sapada-kode-bayar": "unknown" }), /berfungsi/);
    assert.doesNotMatch(notes({ sapada: "degraded" }), /berfungsi/);
    assert.doesNotMatch(notes({ sapada: "unknown" }), /berfungsi/);
    assert.doesNotMatch(notes({}, [incident({ affectedComponentKeys: ["sapada-payment"] })]), /berfungsi/);
    assert.doesNotMatch(notes({}, [incident(), incident({ id: 82, serviceKey: "all", affectedComponentKeys: null })]), /berfungsi/);
  });

  test("counts several affected parts and lists their names", () => {
    const payments = buildStatusBanner(status({ "sapada-qris-generate": "degraded", "sapada-va-bjb": "degraded" }));
    assert.equal(payments.headline, "2 metode pembayaran di SAPADA terganggu");
    assert.deepEqual(payments.affected, ["Pembayaran QRIS", "Pembayaran Virtual Account BJB"]);
    assert.equal(payments.unreported, "Terdeteksi oleh pemantauan otomatis. Belum ada laporan gangguan.");
    const mixed = buildStatusBanner(status({ "sapada-tte": "degraded", "simpul-pad-login": "degraded" }));
    assert.equal(mixed.headline, "2 bagian di 2 layanan terganggu");
    assert.deepEqual(mixed.affected, ["Tanda tangan elektronik di SAPADA", "Login di Simpul PAD"]);
  });

  test("labels only the failures that no report covers", () => {
    const tte = incident({ affectedComponentKeys: ["sapada-tte"] });
    assert.equal(buildStatusBanner(status({ "sapada-tte": "degraded" }, [tte])).unreported, null);
    assert.equal(buildStatusBanner(status({ "sapada-tte": "degraded", "sapada-va-bjb": "degraded" }, [tte])).unreported,
      "Terdeteksi oleh pemantauan otomatis, belum ada laporan: Pembayaran Virtual Account BJB di SAPADA.");
  });

  test("uses the outage tone when a whole site or service is affected", () => {
    const site = buildStatusBanner(status({ "struk-berhadiah": "degraded" }));
    assert.equal(site.tone, "outage");
    assert.equal(site.headline, "Situs Struk Berhadiah terganggu");
    const service = buildStatusBanner(status({ "sapada-tte": "degraded" }, [incident({ affectedComponentKeys: null })]));
    assert.equal(service.tone, "outage");
    assert.equal(service.headline, "SAPADA terganggu");
    assert.match(service.notes.join(" "), /gagal pada Tanda tangan elektronik di SAPADA\./);
    assert.equal(buildStatusBanner(status({}, [incident({ serviceKey: "all", affectedComponentKeys: null })])).headline, "Semua layanan terganggu");
  });

  test("merges legacy payment reports with the methods they cover", () => {
    assert.equal(buildStatusBanner(status({ "sapada-qris-generate": "degraded" }, [incident({ affectedComponentKeys: ["sapada-qris"] })])).headline,
      "Pembayaran QRIS di SAPADA terganggu");
    const broad = buildStatusBanner(status({ "sapada-qris-generate": "degraded" }, [incident({ affectedComponentKeys: ["sapada-payment"] })]));
    assert.equal(broad.headline, "Pembayaran di SAPADA terganggu");
    assert.match(broad.notes.join(" "), /gagal pada Pembayaran QRIS di SAPADA\./);
  });

  test("links every active report and puts disruptions first", () => {
    const html = render(status({}, [maintenance({ state: "scheduled", serviceKey: "bapenda", affectedComponentKeys: null }), incident(),
      incident({ id: 82, serviceKey: "simpul-pad", affectedComponentKeys: ["simpul-pad-login"], title: "Gangguan terdeteksi pada Simpul PAD" })]));
    assert.deepEqual([...html.matchAll(/href="\/incidents\/(\d+)"/g)].map((match) => match[1]), ["81", "82", "90"]);
    assert.match(html, /Pemeliharaan · <strong>Dijadwalkan<\/strong> · Diumumkan/);
  });

  test("shows maintenance in progress separately from failures", () => {
    const began = new Date("2026-12-25T01:00:00Z");
    const update = { id: 1, incidentId: 90, state: "in_progress", message: "", createdAt: began };
    const covered = buildStatusBanner(status({ "sapada-tte": "degraded" }, [maintenance({ affectedComponentKeys: ["sapada-tte"], updates: [update] })]));
    assert.equal(covered.tone, "maintenance");
    assert.equal(covered.headline, "Tanda tangan elektronik di SAPADA sedang dalam pemeliharaan");
    assert.equal(covered.incidents[0].startedAt, began);
    const unrelated = buildStatusBanner(status({ "sapada-storage": "degraded" }, [maintenance({ affectedComponentKeys: ["sapada-tte"] })]));
    assert.equal(unrelated.tone, "partial");
    assert.equal(unrelated.headline, "Penyimpanan berkas di SAPADA terganggu");
    assert.equal(buildStatusBanner(status({}, [maintenance({ state: "scheduled" })])).tone, "operational");
  });

  test("keeps operational and unknown states distinct", () => {
    assert.equal(buildStatusBanner(status()).tone, "operational");
    const stale = buildStatusBanner(status({ "sapada-atr-bpn": "unknown" }));
    assert.equal(stale.tone, "unknown");
    assert.deepEqual(stale.notes, ["Belum ada hasil pemeriksaan terbaru untuk Koneksi data ATR/BPN di SAPADA."]);
    assert.equal(buildStatusBanner(status({}, [], true)).tone, "unknown");
    // Reports limited to the skipped status check do not affect current health.
    assert.equal(buildStatusBanner(status({}, [incident({ affectedComponentKeys: ["sapada-qris-check"] })])).tone, "operational");
  });
});
