import { PlayCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";

// The published version of scripts/video/status-01-cek-gangguan.json. A new upload gets a new address.
const statusVideoUrl = "https://youtu.be/e9TEF11aTpM";

const label = <><HugeiconsIcon icon={PlayCircleIcon} strokeWidth={2} aria-hidden="true" />Video panduan</>;

export function StatusVideoLink() {
  return <Link className="reference-video-link" href={statusVideoUrl} target="_blank" rel="noopener noreferrer">
    {label}<span className="visually-hidden"> membaca halaman ini, buka YouTube di tab baru</span>
  </Link>;
}

/** Holds the link's place while the chart loads. */
export function StatusVideoLinkPlaceholder() {
  return <span className="reference-video-link" aria-hidden="true">{label}</span>;
}
