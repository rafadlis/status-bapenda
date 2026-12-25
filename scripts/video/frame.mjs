#!/usr/bin/env node
// Puts a screen recording in a browser window on a photo background, always at
// the same output size, and writes an H.264 MP4 that plays everywhere.
// See the "Videos" section of docs/video-tutorial.md.
//
//   pnpm video:frame flow.webm flow.mp4 --title "localhost:3000/login"
//
// Needs a full ffmpeg and ffprobe (Playwright's own ffmpeg can only record) and
// Chrome, which draws the window and background once as a PNG.
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import brand from "./brand.mjs";

const run = promisify(execFile);

// CC0 photos (see backgrounds/README.md), chosen with `--background <name>`.
const BACKGROUNDS_DIR = join(dirname(fileURLToPath(import.meta.url)), "backgrounds");
const BACKGROUNDS = readdirSync(BACKGROUNDS_DIR)
  .filter((file) => file.endsWith(".jpg"))
  .map((file) => basename(file, ".jpg"));

const HELP = `Usage: pnpm video:frame <input video> <output.mp4> [options]

Options
  --title <text>       Text in the window's address bar (default: the app's name)
  --background <bg>    A bundled photo (${BACKGROUNDS.join(", ")}; default the app's own),
                       an image file, or a CSS background
  --size <WxH>         Output size (default 1920x1080)
  --margin <px>        Space around the window (default from brand.mjs)
  --crf <n>            H.264 quality, lower is better (default 20)
  --start <seconds>    Skip this much of the input's start (default 0)
  --audio <file>       Sound track to add, aligned with the trimmed start
  -h, --help           Show this help

Record with recordingOptions() from scripts/video/record.mjs: its 1200x640 page
is enlarged 1.5x to fill the default frame.`;

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    title: { type: "string", default: brand.name },
    size: { type: "string", default: "1920x1080" },
    background: { type: "string", default: brand.background },
    margin: { type: "string", default: String(brand.margin ?? 40) },
    crf: { type: "string", default: "20" },
    start: { type: "string", default: "0" },
    audio: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (options.help || positionals.length !== 2) {
  console.log(HELP);
  process.exit(options.help ? 0 : 1);
}

function fail(message) {
  console.error(`video:frame: ${message}`);
  process.exit(1);
}

const [input, output] = positionals.map((path) => resolve(path));
const [outWidth, outHeight] = options.size.split("x").map(Number);
if (!outWidth || !outHeight) fail(`--size must look like 1920x1080, got "${options.size}"`);
const start = Number(options.start);
if (!(start >= 0)) fail(`--start must be a number of seconds, got "${options.start}"`);
const audio = options.audio ? resolve(options.audio) : null;
if (audio && !existsSync(audio)) fail(`no audio file at ${audio}`);

const probe = await run("ffprobe", [
  "-v", "error",
  "-select_streams", "v:0",
  "-show_entries", "stream=width,height,avg_frame_rate",
  "-of", "json",
  input,
]).catch((error) =>
  fail(error.code === "ENOENT" ? "needs ffmpeg and ffprobe (Ubuntu: sudo apt install ffmpeg)" : error.stderr || error.message),
);
const stream = JSON.parse(probe.stdout).streams?.[0];
if (!stream?.width) fail(`no video stream in ${input}`);
const [rateNumerator, rateDenominator] = String(stream.avg_frame_rate).split("/").map(Number);
const fps = rateNumerator && rateDenominator ? Math.round(rateNumerator / rateDenominator) || 25 : 25;

async function backgroundCss(value) {
  const imageFile = BACKGROUNDS.includes(value)
    ? join(BACKGROUNDS_DIR, `${value}.jpg`)
    : /\.(jpe?g|png|webp)$/i.test(value) && existsSync(value)
      ? resolve(value)
      : null;
  if (!imageFile) return value;
  const type = extname(imageFile).toLowerCase() === ".png" ? "png" : extname(imageFile).toLowerCase() === ".webp" ? "webp" : "jpeg";
  const data = (await readFile(imageFile)).toString("base64");
  return `#0b1026 url("data:image/${type};base64,${data}") center / cover no-repeat`;
}
const background = await backgroundCss(options.background);

// Fit the window to the frame, leaving the margin. A recording from
// recordingOptions() (1200x640) is enlarged 1.5x so the page is easy to read; a
// light sharpen keeps the enlarged text crisp.
const BAR = 40;
const RADIUS = 14;
const MARGIN = Number(options.margin);
if (!(MARGIN >= 0)) fail(`--margin must be a number, got "${options.margin}"`);
const scale = Math.min((outWidth - 2 * MARGIN) / stream.width, (outHeight - 2 * MARGIN - BAR) / stream.height);
const even = (value) => Math.floor(value / 2) * 2;
const contentWidth = even(stream.width * scale);
const contentHeight = even(stream.height * scale);
const left = even((outWidth - contentWidth) / 2);
const top = even((outHeight - contentHeight - BAR) / 2);
const contentTop = top + BAR;

const escape = (text) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
const bottom = contentTop + contentHeight;
const right = left + contentWidth;
// Everything is painted except a hole for the page, rounded at the bottom.
const holeMask = `<svg xmlns="http://www.w3.org/2000/svg" width="${outWidth}" height="${outHeight}"><path fill-rule="evenodd" fill="black" d="M0 0H${outWidth}V${outHeight}H0Z M${left} ${contentTop}H${right}V${bottom - RADIUS}A${RADIUS} ${RADIUS} 0 0 1 ${right - RADIUS} ${bottom}H${left + RADIUS}A${RADIUS} ${RADIUS} 0 0 1 ${left} ${bottom - RADIUS}Z"/></svg>`;
const html = `<!doctype html><html><head><style>
  html, body { margin: 0; background: transparent; }
  .scene { position: relative; width: ${outWidth}px; height: ${outHeight}px; background: ${background};
    mask-image: url("data:image/svg+xml,${encodeURIComponent(holeMask)}"); mask-size: 100% 100%; overflow: hidden; }
  .window { position: absolute; left: ${left}px; top: ${top}px; width: ${contentWidth}px; height: ${contentHeight + BAR}px;
    border-radius: ${RADIUS}px; background: #fff; overflow: hidden;
    box-shadow: 0 24px 70px rgb(0 0 0 / .5), 0 8px 20px rgb(0 0 0 / .3), 0 0 0 1px rgb(255 255 255 / .12); }
  .bar { height: ${BAR}px; box-sizing: border-box; display: flex; align-items: center; padding: 0 16px; gap: 8px;
    background: #eef0f4; border-bottom: 1px solid #dde1e7; font: 13px system-ui, sans-serif; color: #4b5563; }
  .dot { width: 12px; height: 12px; border-radius: 50%; flex: none; }
  .address { margin: 0 auto; transform: translateX(-30px); display: flex; align-items: center; gap: 6px;
    min-width: 280px; max-width: 55%; height: 26px; padding: 0 14px; box-sizing: border-box; justify-content: center;
    background: #fff; border: 1px solid #dde1e7; border-radius: 7px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style></head><body><div class="scene"><div class="window"><div class="bar">
  <span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span>
  <span class="address"><svg width="11" height="12" viewBox="0 0 11 12"><rect x="1" y="5" width="9" height="7" rx="1.5" fill="#6b7280"/><path d="M3 5V3.5a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="#6b7280" stroke-width="1.4"/></svg>${escape(options.title)}</span>
</div></div></div></body></html>`;

const work = await mkdtemp(join(tmpdir(), "video-frame-"));
try {
  const framePng = join(work, "frame.png");
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, headless: true } : { channel: "chrome", headless: true },
  );
  try {
    const page = await browser.newPage({ viewport: { width: outWidth, height: outHeight } });
    await page.setContent(html);
    await page.screenshot({ path: framePng, omitBackground: true });
  } finally {
    await browser.close();
  }

  const filter = [
    `color=c=black:s=${outWidth}x${outHeight}:r=${fps}[canvas]`,
    `[0:v]fps=${fps},scale=${contentWidth}:${contentHeight}:flags=lanczos,${scale > 1 ? "unsharp=5:5:0.6:5:5:0," : ""}setsar=1[page]`,
    `[canvas][page]overlay=${left}:${contentTop}:shortest=1[under]`,
    `[under][1:v]overlay=0:0:shortest=1,format=yuv420p[out]`,
  ].join(";");
  await run(
    "ffmpeg",
    [
      "-hide_banner", "-loglevel", "error", "-y",
      ...(start > 0 ? ["-ss", String(start)] : []),
      "-i", input,
      "-loop", "1", "-framerate", String(fps), "-i", framePng,
      ...(audio ? ["-i", audio] : []),
      "-filter_complex", filter,
      "-map", "[out]",
      ...(audio ? ["-map", "2:a", "-c:a", "aac", "-b:a", "160k"] : ["-an"]),
      "-c:v", "libx264", "-preset", "medium", "-crf", options.crf,
      "-movflags", "+faststart",
      output,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  ).catch((error) => fail(error.stderr || error.message));
  console.log(`${output} (${outWidth}x${outHeight}, page ${contentWidth}x${contentHeight})`);
} finally {
  await rm(work, { recursive: true, force: true });
}
