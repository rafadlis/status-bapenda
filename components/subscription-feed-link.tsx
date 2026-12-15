"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function SubscriptionFeedLink({ url }: { url: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  return <div className="subscription-feed-link">
    <label htmlFor="feed-url">Tautan RSS</label>
    <div>
      <input id="feed-url" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      <Button type="button" variant="outline" onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setStatus("copied");
        } catch {
          setStatus("failed");
        }
      }}>{status === "copied" ? "Tersalin" : "Salin tautan"}</Button>
    </div>
    {/* The button label already shows success; a failure must be visible to everyone. */}
    <span className={status === "failed" ? "form-hint" : "visually-hidden"} role="status">{status === "copied" ? "Tautan RSS tersalin." : status === "failed" ? "Tautan tidak dapat disalin. Pilih dan salin secara manual." : ""}</span>
  </div>;
}
