// What makes this app's tutorials its own: background photo, narrator, thumbnail
// texts and how the recorder signs in. No secrets here: the ElevenLabs key stays
// in the dev home on the render machine.
export default {
  /** Short key: dev home ~/.cache/<key>-dev and kit folders <key>-youtube-<slug>. */
  key: "status-bapenda",
  name: "Status Layanan",
  /** Second line under the name on the thumbnail. */
  org: "Bapenda Kabupaten Garut",
  /** Production origin, for the links in descriptions. */
  site: "https://status.bapenda.garutkab.go.id",
  /** YouTube channel named in UPLOAD.md. */
  channel: "Bapenda Garut (@bapenda.garutkab)",
  /** Logo on the thumbnail, relative to the repository root. */
  logo: "public/bapenda-mark.png",
  /** A photo in backgrounds/, without .jpg: a purple aurora. Every app has a different one. */
  background: "aurora",
  /** Photo visible around the browser window, in pixels of the 1920x1080 frame. */
  margin: 64,
  /** The app's own ElevenLabs narrator: Jonathan, a news anchor (Eleven v4, Indonesian). */
  voice: { voiceId: "QC3gSHMyKh8m20lGyUNZ", settings: { stability: 0 } },
  /** Longest narration of one script: every app shares one ElevenLabs quota. */
  maxCharacters: 3_000,
  // The public status page has no accounts, and /admin is not part of any tutorial.
  auth: { mode: "state", sessionPath: null },
  hashtags: ["#StatusLayanan", "#BapendaGarut", "#PajakDaerah"],
  helpLine: "Butuh bantuan? Hubungi Bapenda Garut lewat WhatsApp 0851-8320-5278.",
  note: "Catatan: status, gangguan, dan waktu dalam video ini adalah contoh, bukan kejadian sebenarnya. Narasi menggunakan suara sintetis (AI). Tampilan halaman dapat berbeda dari video setelah pembaruan.",
};
