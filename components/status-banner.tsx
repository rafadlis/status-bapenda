import { Alert02Icon, ArrowRight01Icon, HelpCircleIcon, Tick02Icon, Wrench01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { kindLabel, stateLabel } from "@/lib/incident";
import { formatJakarta } from "@/lib/status";
import type { BannerIncident, BannerTone, StatusBanner as Banner } from "@/lib/status-banner";

const icons: Record<BannerTone, typeof Tick02Icon> = {
  operational: Tick02Icon,
  partial: Alert02Icon,
  outage: Alert02Icon,
  maintenance: Wrench01Icon,
  unknown: HelpCircleIcon,
};

function BannerTime({ date, now }: { date: Date; now: Date }) {
  const sameYear = formatJakarta(date, { year: "numeric" }) === formatJakarta(now, { year: "numeric" });
  const day = formatJakarta(date, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
  return <time dateTime={date.toISOString()}>{day}, {formatJakarta(date, { hour: "2-digit", minute: "2-digit" })} WIB</time>;
}

function IncidentFacts({ incident, now, showKind = false }: { incident: BannerIncident; now: Date; showKind?: boolean }) {
  return <p className="reference-overall-facts">{showKind && <>{kindLabel(incident.kind)} · </>}<strong>{stateLabel(incident.state)}</strong> · {incident.state === "scheduled" ? "Diumumkan" : "Mulai"} <BannerTime date={incident.startedAt} now={now} /></p>;
}

export function StatusBanner({ banner, now }: { banner: Banner; now: Date }) {
  const { tone, headline, affected, notes, incidents, detectedOnly, checkedAt } = banner;
  // One unedited automatic report repeats the headline, so its facts fit in the banner itself.
  // Reports written by administrators and simultaneous reports each keep their own titled row.
  const single = incidents.length === 1 && incidents[0].generatedTitle ? incidents[0] : null;
  return <section className={`reference-overall overall-${tone}`} aria-label="Kondisi layanan saat ini">
    <div className="reference-overall-head">
      <span className="reference-overall-icon" aria-hidden="true"><HugeiconsIcon icon={icons[tone]} strokeWidth={2} /></span>
      <div className="reference-overall-copy">
        <h1>{headline}</h1>
        {affected.length > 0 && <ul className="reference-overall-parts" aria-label="Bagian terdampak">{affected.map((name) => <li key={name}>{name}</li>)}</ul>}
        {notes.map((note) => <p key={note}>{note}</p>)}
        {single && <IncidentFacts incident={single} now={now} />}
        {detectedOnly && <p className="reference-overall-facts">Terdeteksi oleh pemantauan otomatis. Belum ada laporan gangguan.</p>}
      </div>
    </div>
    {!single && incidents.length > 0 && <ul className="reference-overall-reports" aria-label="Laporan aktif">{incidents.map((incident) => <li key={incident.id}>
      <Link className="reference-overall-link" href={`/incidents/${incident.id}`}>{incident.title}<HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden="true" /></Link>
      <IncidentFacts incident={incident} now={now} showKind />
      <p className="reference-overall-facts">Terdampak: {incident.affected.join(", ")}</p>
    </li>)}</ul>}
    <div className="reference-overall-foot">
      <span>{checkedAt ? <>Diperiksa <BannerTime date={checkedAt} now={now} /></> : "Belum ada hasil pemeriksaan"}</span>
      {single && <Link className="reference-overall-link" href={`/incidents/${single.id}`}>Lihat kronologi<span className="visually-hidden"> gangguan</span><HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden="true" /></Link>}
    </div>
  </section>;
}
