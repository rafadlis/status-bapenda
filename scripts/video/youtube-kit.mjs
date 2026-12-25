#!/usr/bin/env node
// Builds a YouTube upload kit for a series of recorded tutorials: one folder per
// video with the MP4, the .srt captions, thumbnail.jpg (1280x720), title.txt,
// description.txt (intro, chapters, links, the series list, help, notes) and
// tags.txt, plus kit.json, semua-thumbnail.png and UPLOAD.md for whoever uploads.
// See "YouTube upload kit" in docs/video-tutorial.md.
//
//   pnpm video:youtube-kit ~/reklame-studio/youtube/reklame.json --check
//   pnpm video:youtube-kit ~/reklame-studio/youtube/reklame.json --out ~/kits/<app>-youtube-reklame
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { z } from "zod";
import brand from "./brand.mjs";
import { thumbnailHtml } from "./thumbnail.mjs";

const run = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const HELP = `Usage: pnpm video:youtube-kit <series.json> [options]

Options
  --out <dir>    Kit folder (default <dev home>/youtube/<app>-youtube-<slug>);
                 without a "slug" in the series file it must be named
                 <app>-youtube-<slug>
  --check        Validate the series and its recordings without writing anything
  -h, --help     Show this help

Each video's "recording" folder (relative to the series file) must hold
<name>.mp4, <name>.srt and timeline.json, as pnpm video:tutorial writes them.

Environment
  TUTORIAL_DEV_HOME  Dev home (default ~/.cache/<app>-dev)
  CHROME_PATH        Browser for the thumbnails (default: installed Google Chrome)`;

// The same rules as lib/video-tutorial/youtube-embed.ts youtubeVideoIdFromUrl: a
// YouTube host and path, so another site's ?v= is never taken for a video.
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
function youtubeId(value) {
  let url;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split("/").filter(Boolean);
  const id = host === "youtu.be"
    ? segments[0]
    : YOUTUBE_HOSTS.has(host)
      ? segments[0] === "watch" ? url.searchParams.get("v")
        : ["embed", "shorts", "live", "v"].includes(segments[0] ?? "") ? segments[1]
          : null
      : null;
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

// YouTube builds chapters only from 3+ timestamps that start at 0:00, each at least 10 s long.
const MIN_CHAPTER_SECONDS = 10;
const MIN_CHAPTERS = 3;

const text = z.string().trim().min(1);
const hashtag = z.string().regex(/^#\S+$/);
const SERIES_SLUG = /^[a-z0-9][a-z0-9-]*$/;
const seriesSchema = z.object({
  slug: z.string().regex(SERIES_SLUG).optional().describe("Series key: Drive folder <app>-youtube-<slug> and the Katalog Video series"),
  series: text.describe("Playlist name, also the heading of the series list"),
  badge: text.describe("Thumbnail corner label, e.g. Seri BPHTB"),
  hashtags: z.array(hashtag).max(15).default(brand.hashtags),
  tags: z.array(text).default([]),
  note: text.optional(),
  videos: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
        recording: text,
        title: text.max(100),
        audience: text.describe("Thumbnail badge, e.g. Untuk Kuasa Pajak or Untuk Petugas"),
        visibility: z.enum(["publik", "tidak-publik"]).default("publik"),
        intro: text,
        chapters: z.array(z.tuple([z.number().int().positive(), text])).default([]),
        links: z.array(z.tuple([text, z.string().startsWith("/")])).default([]),
        tags: z.array(text).default([]),
        hashtags: z.array(hashtag).max(15).optional().describe("Replaces the series hashtags for this video"),
        youtube: z.url().refine((value) => youtubeId(value) !== null, "not a YouTube video link").optional(),
        thumbnail: z.object({
          lines: z.tuple([text, text]),
          sub: text,
          at: z.number().nonnegative().describe("Video second of the background frame"),
          focus: z.tuple([z.number(), z.number()]).optional().describe("Point of the 1920x1080 frame to show right of the title"),
          scale: z.number().min(1).max(3).default(1.05),
        }),
      }),
    )
    .min(1),
});

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    check: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

function fail(message) {
  console.error(`video:youtube-kit: ${message}`);
  process.exit(1);
}

if (options.help) {
  console.log(HELP);
  process.exit(0);
}
if (positionals.length !== 1) {
  console.log(HELP);
  process.exit(1);
}
const devHome = resolve(process.env.TUTORIAL_DEV_HOME ?? join(homedir(), ".cache", `${brand.key}-dev`));
const seriesFile = resolve(positionals[0]);
if (!existsSync(seriesFile)) fail(`no series file at ${seriesFile}`);
const parsed = seriesSchema.safeParse(JSON.parse(await readFile(seriesFile, "utf8")));
if (!parsed.success) fail(`${seriesFile}:\n${z.prettifyError(parsed.error)}`);
const series = parsed.data;
const outDir = resolve(
  options.out ?? join(devHome, "youtube", series.slug ? `${brand.key}-youtube-${series.slug}` : basename(seriesFile).replace(/\.json$/, "")),
);
// Videos never go in the repository: kits hold large MP4s and change with every recording.
const fromRepo = relative(repo, outDir);
if (!fromRepo.startsWith("..") && !isAbsolute(fromRepo)) fail(`--out ${outDir} is inside the repository; write the kit outside it`);

function mmss(seconds) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Total length as YouTube counts it: commas between tags, quotes around tags with spaces.
function tagsLength(tags) {
  return tags.reduce((sum, tag) => sum + tag.length + (tag.includes(" ") ? 2 : 0), 0) + Math.max(0, tags.length - 1);
}

async function readRecording(video) {
  const folder = resolve(dirname(seriesFile), video.recording);
  const files = { mp4: join(folder, `${video.name}.mp4`), srt: join(folder, `${video.name}.srt`), timeline: join(folder, "timeline.json") };
  for (const file of Object.values(files)) if (!existsSync(file)) throw new Error(`${video.name}: missing ${file}`);
  const { trimStart, end, timeline } = JSON.parse(await readFile(files.timeline, "utf8"));
  const starts = new Map(timeline.map((entry) => [entry.step, entry.start - trimStart]));
  const contact = join(folder, "contact.png");
  return { ...files, contact: existsSync(contact) ? contact : null, starts, duration: end - trimStart };
}

function chapterLines(video, { starts, duration }) {
  if (video.chapters.length === 0) return [];
  if (video.chapters.length < MIN_CHAPTERS) throw new Error(`${video.name}: YouTube needs at least ${MIN_CHAPTERS} chapters (or none)`);
  const marks = video.chapters.map(([step, label], i) => {
    if (!starts.has(step)) throw new Error(`${video.name}: chapter "${label}" names step ${step}, which the recording does not have`);
    return { at: i === 0 ? 0 : starts.get(step), label };
  });
  return marks.map(({ at, label }, i) => {
    const next = i + 1 < marks.length ? marks[i + 1].at : duration;
    if (Math.floor(next) - Math.floor(at) < MIN_CHAPTER_SECONDS) {
      throw new Error(`${video.name}: chapter "${label}" lasts ${(next - at).toFixed(1)} s; YouTube needs ${MIN_CHAPTER_SECONDS} s (merge it with a neighbour)`);
    }
    return `${mmss(at)} ${label}`;
  });
}

function description(video, index, chapters) {
  const list = series.videos.map((other, j) => {
    const link = other.youtube ? ` ${other.youtube}` : "";
    return `${j + 1}. ${other.title}${j === index ? " (video ini)" : link}`;
  });
  const parts = [
    video.intro,
    chapters.length ? `Isi video:\n${chapters.join("\n")}` : null,
    video.links.length ? `Tautan:\n${video.links.map(([label, path]) => `• ${label}: ${brand.site}${path}`).join("\n")}` : null,
    series.videos.length > 1 ? `Seri ${series.series}:\n${list.join("\n")}` : null,
    brand.helpLine,
    series.note ?? brand.note,
    (video.hashtags ?? series.hashtags).join(" "),
  ];
  const result = parts.filter(Boolean).join("\n\n");
  if (/[<>]/.test(result)) throw new Error(`${video.name}: YouTube refuses < and > in descriptions`);
  if (result.length > 5000) throw new Error(`${video.name}: description is ${result.length} characters; YouTube allows 5000`);
  return result;
}

function videoTags(video) {
  const tags = [...new Set([...series.tags, ...video.tags])];
  if (tagsLength(tags) > 500) throw new Error(`${video.name}: tags take ${tagsLength(tags)} characters; YouTube allows 500`);
  return tags;
}

const escapeHtml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataUrl = async (file, type) => `data:${type};base64,${(await readFile(file)).toString("base64")}`;

// Where the 1920x1080 frame sits on the 1280x720 thumbnail. Its left part lies under
// the title panel, so the detail worth showing is moved right of it.
function framePlacement({ focus, scale }) {
  const s = scale * (1280 / 1920);
  const width = 1920 * s;
  const height = 1080 * s;
  if (!focus) return { left: 258, top: 0, width, height };
  const left = Math.min(560, Math.max(1280 - width, 930 - focus[0] * s));
  const top = Math.min(0, Math.max(720 - height, 380 - focus[1] * s));
  return { left, top, width, height };
}

async function renderThumbnails(kit, recordings) {
  const { chromium } = await import("playwright-core");
  const browser = await chromium
    .launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, headless: true } : { channel: "chrome", headless: true })
    .catch((error) => fail(`could not start Chrome (${error.message.split("\n")[0]}); set CHROME_PATH`));
  const scratch = await mkdtemp(join(tmpdir(), "youtube-kit-"));
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const logoUrl = await dataUrl(join(repo, brand.logo), brand.logo.endsWith(".svg") ? "image/svg+xml" : brand.logo.endsWith(".webp") ? "image/webp" : "image/png");
    for (const [index, video] of series.videos.entries()) {
      const recording = recordings[index];
      const at = Math.min(video.thumbnail.at, Math.max(0, recording.duration - 0.5));
      const frame = join(scratch, `${video.name}.png`);
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", at.toFixed(2), "-i", recording.mp4, "-frames:v", "1", frame]);
      await page.setContent(thumbnailHtml({ video, series, index, frameUrl: await dataUrl(frame, "image/png"), logoUrl, framePlacement, escapeHtml }), { waitUntil: "load" });
      await page.evaluate(async () => {
        await document.fonts.ready;
        // Shrink the headline until every line fits in data-fit pixels.
        const heading = document.querySelector("h1");
        const fit = Number(heading.dataset.fit ?? 600);
        let size = Number.parseFloat(getComputedStyle(heading).fontSize);
        while (size > 40 && [...heading.children].some((line) => line.offsetWidth > fit)) heading.style.fontSize = `${(size -= 2)}px`;
      });
      await page.screenshot({ path: join(outDir, video.name, "thumbnail.jpg"), type: "jpeg", quality: 90 });
    }
    // One sheet of every thumbnail, to check them without opening each file.
    const cells = await Promise.all(
      kit.map(async (entry) => `<figure><img src="${await dataUrl(join(outDir, entry.name, "thumbnail.jpg"), "image/jpeg")}"><figcaption>${escapeHtml(entry.name)}</figcaption></figure>`),
    );
    await page.setViewportSize({ width: 1320, height: 400 });
    await page.setContent(
      `<!doctype html><style>body{margin:0;padding:12px;background:#111;color:#ddd;font:14px sans-serif;display:grid;grid-template-columns:repeat(4,1fr);gap:12px}figure{margin:0}img{width:100%;display:block}figcaption{padding:4px 0}</style>${cells.join("")}`,
      { waitUntil: "load" },
    );
    await page.screenshot({ path: join(outDir, "semua-thumbnail.png"), fullPage: true });
  } finally {
    await browser.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

function uploadGuide(kit) {
  const rows = kit.map((entry, i) => `| ${i + 1} | \`${entry.name}\` | ${entry.title} | ${entry.visibility === "publik" ? "Publik" : "Tidak publik"} |`);
  return `# Unggah ke YouTube: ${series.series}

Unggah hanya setelah pemilik ${brand.name} menyetujui video ini, lewat YouTube Studio (studio.youtube.com)
pada kanal **${brand.channel}**. Untuk setiap folder:

1. **Buat → Upload video**, pilih file \`.mp4\`.
2. **Judul**, **Deskripsi** dan **Tag**: tempel \`title.txt\`, \`description.txt\` dan \`tags.txt\`.
3. **Thumbnail**: \`thumbnail.jpg\`. **Playlist**: "${series.series}". **Penonton**: tidak dibuat untuk anak-anak.
4. **Konten yang diubah** = **Tidak** (rekaman aplikasi sungguhan; narasi AI tidak meniru orang sungguhan dan disebut di deskripsi).
5. **Subtitel**: unggah file \`.srt\` dengan pengaturan waktu, bahasa Indonesia.
6. **Visibilitas** sesuai tabel.

| # | Folder | Judul | Visibilitas |
| --- | --- | --- | --- |
${rows.join("\n")}
`;
}

const recordings = [];
const kit = [];
try {
  const names = new Set();
  for (const [index, video] of series.videos.entries()) {
    if (names.has(video.name)) throw new Error(`${video.name}: named twice`);
    names.add(video.name);
    if (/[<>]/.test(video.title)) throw new Error(`${video.name}: YouTube refuses < and > in titles`);
    const recording = await readRecording(video);
    recordings.push(recording);
    kit.push({
      name: video.name,
      title: video.title,
      description: description(video, index, chapterLines(video, recording)),
      tags: videoTags(video),
      playlist: series.series,
      visibility: video.visibility,
      audience: video.audience,
      duration: Math.round(recording.duration * 10) / 10,
      syntheticMedia: false,
      language: "id",
      category: "Pendidikan",
    });
  }
} catch (error) {
  fail(error.message);
}

if (options.check) {
  for (const entry of kit) console.log(`ok  ${entry.name}  ${mmss(entry.duration)}  ${entry.title}`);
  process.exit(0);
}

await mkdir(outDir, { recursive: true });
for (const [index, entry] of kit.entries()) {
  const folder = join(outDir, entry.name);
  await mkdir(folder, { recursive: true });
  await copyFile(recordings[index].mp4, join(folder, `${entry.name}.mp4`));
  await copyFile(recordings[index].srt, join(folder, `${entry.name}.srt`));
  await copyFile(recordings[index].timeline, join(folder, "timeline.json"));
  if (recordings[index].contact) await copyFile(recordings[index].contact, join(folder, "contact.png"));
  await writeFile(join(folder, "title.txt"), `${entry.title}\n`);
  await writeFile(join(folder, "description.txt"), `${entry.description}\n`);
  await writeFile(join(folder, "tags.txt"), `${entry.tags.join(", ")}\n`);
}
await renderThumbnails(kit, recordings);
await writeFile(join(outDir, "kit.json"), `${JSON.stringify(kit, null, 2)}\n`);
await writeFile(join(outDir, "UPLOAD.md"), uploadGuide(kit));
// The series file travels with the kit, so anyone can add the YouTube links and rebuild it.
await copyFile(seriesFile, join(outDir, "seri.json"));
console.log(`${kit.length} videos in ${outDir}\ncheck the thumbnails: ${join(outDir, "semua-thumbnail.png")}`);
