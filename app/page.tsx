import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { HistoryChart } from "@/components/history-chart";
import { HistoryChartSkeleton } from "@/components/history-chart-skeleton";
import { IncidentRow } from "@/components/incident-row";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { PageLoading } from "@/components/page-loading";
import { getHistoryRange } from "@/lib/history-range";
import { incidentAffectsService } from "@/lib/incident-service";
import { incidentAffectsMonitoring } from "@/lib/incident-components";
import { getStatusData, loadCurrentStatusRows } from "@/lib/status";
import { isAdmin } from "@/lib/auth";
import { absoluteUrl, pageMetadata, serializeJsonLd, siteDescription, siteName } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMetadata(siteName, siteDescription, "/"),
  title: { absolute: siteName },
};

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: siteName,
  url: absoluteUrl("/"),
  description: siteDescription,
  inLanguage: "id-ID",
  publisher: {
    "@type": "GovernmentOrganization",
    name: "Badan Pendapatan Daerah Kabupaten Garut",
    url: "https://bapenda.garutkab.go.id/",
    logo: absoluteUrl("/bapenda-mark.png"),
  },
};

type HomeProps = { searchParams: Promise<{ range?: string | string[] }> };

export default function Home({ searchParams }: HomeProps) {
  return <div className="status-site reference-site"><AutoRefresh /><SiteHeader />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(websiteJsonLd) }} />
    <Suspense fallback={<PageLoading page="home" />}><SelectedRangeStatus searchParams={searchParams} /></Suspense>
    <SiteFooter /></div>;
}

async function SelectedRangeStatus({ searchParams }: HomeProps) {
  const range = getHistoryRange((await searchParams).range);
  return <Suspense key={range.key} fallback={<PageLoading page="home" range={range} />}>
    <LiveStatus range={range} />
  </Suspense>;
}

type HistoryRange = ReturnType<typeof getHistoryRange>;
type StatusData = Awaited<ReturnType<typeof getStatusData>>;

// The headline needs only the latest checks and incidents. It streams as soon as those arrive,
// while the history chart waits for the slower aggregation of the selected range.
async function LiveStatus({ range }: { range: HistoryRange }) {
  await connection();
  const now = new Date();
  const currentRows = loadCurrentStatusRows();
  // Start the history aggregation now so it overlaps the headline's queries. getStatusData never rejects.
  const history = getStatusData(range, now, currentRows);
  const [data, canReport] = await Promise.all([getStatusData(null, now, currentRows), isAdmin()]);
  const active = data.incidents.filter((incident) => incident.state !== "resolved");
  const monitoredIncidents = active.filter(incidentAffectsMonitoring);
  const hasDisruption = monitoredIncidents.some((incident) => incident.kind !== "maintenance");
  const state = hasDisruption || data.state === "degraded" ? "degraded" : data.state;
  const copy = state === "degraded" ? { title: "Layanan sedang terganggu", detail: "Satu atau lebih layanan atau integrasi bermasalah. Lihat status tiap komponen dan pembaruan pengelola di bawah." }
    : state === "operational" ? { title: "Semua layanan beroperasi", detail: "Tidak ada gangguan yang diketahui pada layanan dan integrasi yang dipantau." }
      : { title: "Status belum dapat dipastikan", detail: "Setidaknya satu layanan atau integrasi belum memiliki pemeriksaan terbaru. Status akan diperbarui setelah pemeriksaan berikutnya." };

  return <main className="site-width reference-main">
    <section className={`reference-overall overall-${state}`} aria-label="Kondisi layanan saat ini"><div className="reference-overall-head"><span className="reference-overall-icon" aria-hidden="true">{state === "operational" ? "✓" : state === "degraded" ? "!" : "?"}</span><h1>{copy.title}</h1></div><div className="reference-overall-body"><p>{copy.detail}</p>{monitoredIncidents[0] && <Link href={`/incidents/${monitoredIncidents[0].id}`}>{monitoredIncidents[0].title}</Link>}</div></section>

    <Suspense fallback={<HistoryChartSkeleton range={range} />}>
      <StatusHistory range={range} now={now} history={history} active={active} monitoredIncidents={monitoredIncidents} canReport={canReport} />
    </Suspense>
  </main>;
}

async function StatusHistory({ range, now, history, active, monitoredIncidents, canReport }: {
  range: HistoryRange;
  now: Date;
  history: Promise<StatusData>;
  active: StatusData["incidents"];
  monitoredIncidents: StatusData["incidents"];
  canReport: boolean;
}) {
  const data = await history;
  const serviceStatuses = data.services.map((service) => ({
    ...service,
    state: monitoredIncidents.some((incident) => incidentAffectsService(incident.serviceKey, service.service.key) && incident.kind !== "maintenance") ? "degraded" as const : service.state,
  }));

  return <>
    {data.dataError
      // The headline above can still be current; don't show its components as unknown with empty bars.
      ? <p className="muted-box reference-history-unavailable">Riwayat pemeriksaan belum dapat dimuat. Muat ulang halaman beberapa saat lagi.</p>
      : <HistoryChart services={serviceStatuses} components={data.components} selectedRange={range.key} now={now} canReport={canReport} />}
    <div className="reference-history-action"><Link href="/history">Lihat riwayat pembaruan</Link></div>

    {active.length > 0 && <section className="reference-updates" aria-labelledby="updates-title"><div className="reference-updates-heading"><h2 id="updates-title">Pembaruan terkini</h2><Link href="/history">Semua riwayat</Link></div><div>{active.map((incident) => <IncidentRow incident={incident} key={incident.id} />)}</div></section>}
    <p className="reference-disclaimer">Halaman ini memantau ketersediaan SAPADA, Struk Berhadiah, Simpul PAD, SOP Studio, Bapenda Belajar, dan situs Bapenda Kabupaten Garut. Pemeriksaan dijadwalkan setiap lima menit. Status menjadi belum diketahui jika tidak ada hasil baru selama 20 menit.</p>
  </>;
}
