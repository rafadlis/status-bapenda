import { HistoryChartSkeleton } from "@/components/history-chart-skeleton";
import { defaultHistoryRange, getHistoryRange } from "@/lib/history-range";

type Page = "home" | "history" | "checks" | "incident" | "admin" | "subscribe";

const labels: Record<Page, string> = {
  home: "Memuat status layanan",
  history: "Memuat riwayat pembaruan",
  checks: "Memuat detail pemeriksaan",
  incident: "Memuat kronologi pembaruan",
  admin: "Memuat halaman pengelola",
  subscribe: "Memuat pilihan langganan",
};

export function PageLoading({ page, range = defaultHistoryRange }: { page: Page; range?: ReturnType<typeof getHistoryRange> }) {
  const reference = page === "home" || page === "history" || page === "incident";
  return <main className={`site-width page-loading ${reference ? `reference-${page === "home" ? "main" : page === "incident" ? "incident-page" : "history-page"}` : "subpage-main"}`} role="status" aria-live="polite">
    <span className="visually-hidden">{labels[page]}…</span>
    {page === "home" ? <>
      <div className="reference-overall loading-overall">
        <div className="reference-overall-head"><span className="reference-overall-icon" /><div className="reference-overall-copy"><span className="loading-line loading-title" /><span className="loading-line loading-body" /></div></div>
        <div className="reference-overall-foot"><span className="loading-line loading-check" /></div>
      </div>
      <HistoryChartSkeleton range={range} />
    </> : page === "incident" ? <>
      <span className="loading-line loading-short" />
      <div className="loading-card loading-incident-summary"><span className="loading-line loading-title" /><span className="loading-line loading-body" /><span className="loading-line loading-short" /></div>
      <div className="loading-card loading-incident-section"><span className="loading-line loading-short" /><span className="loading-line loading-bars" /></div>
      <div className="loading-card loading-incident-section"><span className="loading-line loading-short" /><span className="loading-line loading-body" /><span className="loading-line loading-body" /></div>
    </> : <>
      <span className="loading-line loading-short" />
      <span className="loading-line loading-title" />
      <div className="loading-list"><span /><span /><span /></div>
    </>}
  </main>;
}
