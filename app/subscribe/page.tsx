import { Suspense } from "react";
import Link from "next/link";
import { PageLoading } from "@/components/page-loading";
import { SiteFooter, SiteHeader, whatsappHref } from "@/components/site-header";
import { SubscriptionFeedLink } from "@/components/subscription-feed-link";
import { SubscriptionPicker } from "@/components/subscription-picker";
import { absoluteUrl, pageMetadata } from "@/lib/seo";
import { parseSubscriptionKeys, subscriptionFeedPath, subscriptionLabels } from "@/lib/subscriptions";

export const metadata = pageMetadata(
  "Berlangganan pembaruan",
  "Ikuti informasi gangguan dan pemeliharaan untuk layanan atau komponen Bapenda Garut yang Anda pilih lewat RSS.",
  "/subscribe",
);

type SubscribeProps = { searchParams: Promise<{ component?: string | string[] }> };

export default function SubscribePage({ searchParams }: SubscribeProps) {
  return <div className="status-site"><SiteHeader />
    <Suspense fallback={<PageLoading page="subscribe" />}><SubscribeContent searchParams={searchParams} /></Suspense>
    <SiteFooter /></div>;
}

async function SubscribeContent({ searchParams }: SubscribeProps) {
  const params = await searchParams;
  const parsed = parseSubscriptionKeys(params.component === undefined ? [] : [params.component].flat(), "feed");
  const keys = parsed ?? null;
  const feedPath = subscriptionFeedPath(keys);
  return <main className="site-width subpage-main subscribe-main">
    <span className="eyebrow">BERLANGGANAN</span><h1>Ikuti pembaruan layanan</h1>
    <p className="page-description">Pilih satu atau beberapa komponen untuk mendapat informasi gangguan dan pemeliharaan yang relevan saja. Informasi yang berlaku untuk semua layanan, atau untuk seluruh layanan tanpa komponen tertentu, tetap disertakan.</p>
    {parsed === undefined && <p className="form-feedback form-error" role="alert">Sebagian komponen pada tautan tidak dikenal. Pilih kembali komponen yang ingin diikuti.</p>}
    <section className="admin-section" aria-labelledby="rss-title">
      <h2 id="rss-title">RSS</h2>
      <form className="admin-form subscribe-form" action="/subscribe" method="get">
        <SubscriptionPicker channel="feed" name="component" defaultSelected={keys}
          legend="Komponen yang diikuti" description="Kosongkan pilihan untuk mengikuti semua layanan dan komponen." />
        <button type="submit">Buat tautan RSS</button>
      </form>
      <div className="subscribe-result">
        <p><strong>{keys ? subscriptionLabels(keys, "feed").join(", ") : "Semua layanan dan komponen"}</strong></p>
        <SubscriptionFeedLink key={feedPath} url={absoluteUrl(feedPath)} />
        <p className="form-hint">Tempel tautan ini di aplikasi pembaca RSS. <Link className="text-link" href={feedPath}>Buka feed</Link></p>
      </div>
    </section>
    <section className="admin-section" aria-labelledby="whatsapp-title">
      <h2 id="whatsapp-title">Peringatan WhatsApp</h2>
      <p className="page-description">Peringatan gangguan otomatis lewat WhatsApp dikirim ke penerima yang didaftarkan pengelola, untuk semua komponen atau hanya komponen tertentu. Hubungi Bapenda Garut lewat <Link className="text-link" href={whatsappHref} target="_blank" rel="noopener noreferrer">WhatsApp 0851-8320-5278</Link> dan sebutkan komponen yang ingin dipantau.</p>
    </section>
  </main>;
}
