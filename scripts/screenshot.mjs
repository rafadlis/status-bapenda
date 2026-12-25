#!/usr/bin/env node
// Takes screenshots of a running app instance for visual review by people and
// coding agents. See docs/video-tutorial.md.
//
//   pnpm shot /dasbor /masuk --viewport desktop,mobile --theme light,dark
//
// It signs in with the dev test account, keeps the session (and the 30-day
// trusted-device cookie) in the dev home, and writes PNGs outside the repository:
// files inside the worktree make Turbopack recompile and reload the dev server.
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import brand from "./video/brand.mjs";

const PRESETS = {
  // The routes worth a look after any change; fill in this app's own.
  core: ["/"],
};

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};

const HELP = `Usage: pnpm shot [routes...] [options]

Routes are paths such as /dasbor or full URLs. Without routes, --preset core is used.

Options
  --preset <name>        Route list: ${Object.keys(PRESETS).join(", ")}
  --viewport <list>      desktop, tablet, mobile (comma separated, default desktop)
  --theme <list>         light, dark (comma separated, default light)
  --base <url>           App origin (default $TUTORIAL_SHOT_BASE or http://localhost:3000)
  --out <dir>            Output directory (default <dev home>/screenshots/<timestamp>)
  --wait-for <text>      Also wait until this text is visible on every page
  --viewport-only        Capture the visible viewport instead of the full page
  --hidpi                Use device scale factor 2 (sharper, larger files)
  --video                Also record each page visit as WebM (needs Playwright's ffmpeg:
                         pnpm exec playwright-core install ffmpeg)
  --dev-overlay          Keep the Next.js dev indicator in the capture
  --anonymous            Do not sign in
  --relogin              Discard the saved session and sign in again
  -h, --help             Show this help

Environment
  TUTORIAL_DEV_HOME        Dev home with account.json (default ~/.cache/<app>-dev)
  TUTORIAL_SHOT_EMAIL, TUTORIAL_SHOT_PASSWORD, TUTORIAL_SHOT_TOTP_SECRET
                         Override account.json
  CHROME_PATH            Browser executable (default: installed Google Chrome)`;

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    preset: { type: "string" },
    viewport: { type: "string", default: "desktop" },
    theme: { type: "string", default: "light" },
    base: { type: "string", default: process.env.TUTORIAL_SHOT_BASE ?? "http://localhost:3000" },
    out: { type: "string" },
    "wait-for": { type: "string" },
    "viewport-only": { type: "boolean", default: false },
    hidpi: { type: "boolean", default: false },
    video: { type: "boolean", default: false },
    "dev-overlay": { type: "boolean", default: false },
    anonymous: { type: "boolean", default: false },
    relogin: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (options.help) {
  console.log(HELP);
  process.exit(0);
}

const devHome = resolve(process.env.TUTORIAL_DEV_HOME ?? join(homedir(), ".cache", `${brand.key}-dev`));
const base = new URL(options.base).origin;
const viewports = list(options.viewport, VIEWPORTS, "viewport");
const themes = list(options.theme, { light: true, dark: true }, "theme");
const routes = positionals.length > 0 ? positionals : presetRoutes(options.preset ?? "core");
const outDir = resolve(options.out ?? join(devHome, "screenshots", timestamp()));
// Playwright writes videos under random names into a temporary folder of this
// run; each is saved next to its PNG and the folder is removed at the end.
let videoDir;
const authFile = join(devHome, "screenshot-auth", `${new URL(base).host.replace(/[^\w.-]/g, "_")}.json`);

function list(value, allowed, label) {
  const items = value.split(",").map((item) => item.trim()).filter(Boolean);
  for (const item of items) {
    if (!(item in allowed)) fail(`Unknown ${label} "${item}". Use: ${Object.keys(allowed).join(", ")}`);
  }
  return items;
}

function presetRoutes(name) {
  const preset = PRESETS[name];
  if (!preset) fail(`Unknown preset "${name}". Use: ${Object.keys(PRESETS).join(", ")}`);
  return preset;
}

function timestamp() {
  const now = new Date();
  const pad = (number) => String(number).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function fail(message) {
  console.error(`shot: ${message}`);
  process.exit(1);
}

function slug(route) {
  const url = new URL(route, base);
  const text = `${url.pathname}${url.search}`.replace(/^\/+|\/+$/g, "").replace(/[^\w-]+/g, "_");
  return text || "root";
}

async function readAccount() {
  const fromEnv = {
    email: process.env.TUTORIAL_SHOT_EMAIL,
    password: process.env.TUTORIAL_SHOT_PASSWORD,
    totpSecret: process.env.TUTORIAL_SHOT_TOTP_SECRET,
  };
  if (fromEnv.email && fromEnv.password) return fromEnv;
  const file = join(devHome, "account.json");
  if (!existsSync(file)) {
    fail(`No test account. Create ${file} with {"email","password","totpSecret"} (see docs/video-tutorial.md).`);
  }
  const account = JSON.parse(await readFile(file, "utf8"));
  if (!account.email || !account.password) fail(`${file} needs "email" and "password".`);
  return account;
}

// better-auth keys HMAC-SHA1 with the stored secret string itself, not base32.
function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hash = createHmac("sha1", Buffer.from(secret.trim())).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function hasSession(context) {
  if (brand.auth.sessionPath === null) return true;
  try {
    const response = await context.request.get(`${base}${brand.auth.sessionPath}`, { timeout: 120_000 });
    if (!response.ok()) return false;
    const body = await response.json().catch(() => null);
    return Boolean(body?.user);
  } catch {
    return false;
  }
}

async function signIn(context) {
  const account = await readAccount();
  const headers = { Origin: base };
  const signInResponse = await context.request.post(`${base}/api/auth/sign-in/email`, {
    data: { email: account.email, password: account.password },
    headers,
    timeout: 120_000,
  });
  const signInBody = await signInResponse.json().catch(() => ({}));
  if (!signInResponse.ok()) {
    fail(`Sign-in failed (${signInResponse.status()}): ${signInBody?.message ?? "no message"}`);
  }
  if (!signInBody?.twoFactorRedirect) return;
  if (!account.totpSecret) fail("The account needs TOTP but account.json has no totpSecret.");

  // A code is accepted once; on a window edge, wait for the next window and retry.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, 30_500 - (Date.now() % 30_000)));
    const response = await context.request.post(`${base}/api/auth/two-factor/verify-totp`, {
      data: { code: totp(account.totpSecret), trustDevice: true },
      headers,
      timeout: 60_000,
    });
    if (response.ok()) return;
    if (attempt > 0) {
      const body = await response.json().catch(() => ({}));
      fail(`TOTP verification failed (${response.status()}): ${body?.message ?? "no message"}`);
    }
  }
}

async function authenticatedState(browser) {
  if (options.anonymous) return undefined;
  const saved = !options.relogin && existsSync(authFile) ? authFile : undefined;
  const context = await browser.newContext({ storageState: saved });
  try {
    if (saved && (await hasSession(context))) return authFile;
    if (brand.auth.mode === "state") fail(`No valid session in ${authFile}: write it from a preparation, or use --anonymous.`);
    process.stdout.write(`Signing in to ${base}... `);
    await signIn(context);
    if (!(await hasSession(context))) fail("Signed in, but the app reports no session.");
    await mkdir(join(devHome, "screenshot-auth"), { recursive: true, mode: 0o700 });
    await writeFile(authFile, JSON.stringify(await context.storageState()), { mode: 0o600 });
    console.log("ok");
    return authFile;
  } finally {
    await context.close();
  }
}

async function waitUntilSettled(page) {
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  const settled = await page
    .waitForFunction(
      () => {
        const visible = (element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
        };
        const loadingText = [...document.querySelectorAll("body *")].some(
          (element) =>
            element.childElementCount === 0 && /^Memuat(\.{0,3}|…)$/.test(element.textContent?.trim() ?? "") && visible(element),
        );
        const busy = [...document.querySelectorAll('[data-slot="skeleton"], [aria-busy="true"]')].some(visible);
        return !loadingText && !busy;
      },
      undefined,
      { timeout: 30_000, polling: 250 },
    )
    .then(() => true)
    .catch(() => false);
  if (options["wait-for"]) {
    await page.getByText(options["wait-for"]).first().waitFor({ state: "visible", timeout: 30_000 });
  }
  // Fonts and the last layout pass.
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await page.waitForTimeout(400);
  return settled;
}

const CONNECTION_LOST = /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|ERR_SOCKET_NOT_CONNECTED|Target page, context or browser has been closed/;

async function waitForServer(limitMs = 180_000) {
  const started = Date.now();
  while (Date.now() - started < limitMs) {
    try {
      const response = await fetch(`${base}${brand.auth.sessionPath ?? "/"}`, { signal: AbortSignal.timeout(10_000) });
      if (response.status < 500) return true;
    } catch {}
    await new Promise((done) => setTimeout(done, 3_000));
  }
  return false;
}

async function shootRoute(context, route, viewportName, theme) {
  const page = await context.newPage().catch((error) => {
    if (options.video && /ffmpeg/i.test(error.message)) {
      fail("--video needs Playwright's ffmpeg. Run: pnpm exec playwright-core install ffmpeg");
    }
    throw error;
  });
  const problems = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message.split("\n")[0]}`));
  page.on("console", (message) => {
    const text = message.text().split("\n")[0];
    // The response listener reports failed loads with their path.
    if (message.type() === "error" && !text.startsWith("Failed to load resource")) {
      problems.push(`console: ${text.slice(0, 300)}`);
    }
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (response.status() >= 500 || (response.status() >= 400 && url.origin === base)) {
      problems.push(`HTTP ${response.status()} ${url.origin === base ? url.pathname : url.href.slice(0, 120)}`);
    }
  });

  const target = new URL(route, base).toString();
  const file = join(outDir, `${slug(route)}--${viewportName}-${theme}.png`);
  const video = page.video();
  let captured = null;
  try {
    // A cold dev route can take a minute or more to compile. Do not wait for the
    // whole streamed document: a hung Suspense boundary should still be captured.
    await page.goto(target, { waitUntil: "commit", timeout: 180_000 });
    await page.waitForLoadState("domcontentloaded", { timeout: 60_000 }).catch(() => {
      problems.push("the HTML stream did not finish within 60 s (a Suspense boundary may hang)");
    });
    const settled = await waitUntilSettled(page);
    // The app's own offline screen means the server dropped during the capture.
    if (await page.locator("#offline-title").isVisible()) {
      return { route, file: null, problems: [...problems, "the app showed its offline screen"], connectionLost: true };
    }
    if (!settled) problems.push("still showing loading placeholders after 30 s");
    const finalPath = new URL(page.url()).pathname;
    if (finalPath !== new URL(target).pathname) problems.push(`redirected to ${finalPath}`);
    if (await page.locator('body[data-screen-concealed="true"]').count()) {
      problems.push("privacy cover was shown; the capture may be blank");
    }
    const overlayOpen = await page.evaluate(() =>
      Boolean(
        document
          .querySelector("nextjs-portal")
          ?.shadowRoot?.querySelector("[data-nextjs-dialog-content], [data-nextjs-error-overlay-nav]"),
      ),
    );
    if (overlayOpen) problems.push("Next.js error overlay is open");
    else if (!options["dev-overlay"]) {
      await page
        .evaluate(() => {
          const style = document.createElement("style");
          style.textContent = "nextjs-portal { display: none !important; }";
          (document.head ?? document.documentElement).append(style);
        })
        .catch(() => undefined);
    }
    await page.screenshot({
      path: file,
      fullPage: !options["viewport-only"],
      animations: "disabled",
      caret: "hide",
    });
    captured = { route, file, problems };
    // Hold the settled page for a moment so the video ends on the result.
    if (video) await page.waitForTimeout(1_500);
    return captured;
  } catch (error) {
    const message = error.message.split("\n")[0];
    return { route, file: null, problems: [...problems, `failed: ${message}`], connectionLost: CONNECTION_LOST.test(message) };
  } finally {
    await page.close().catch(() => undefined);
    // The video is written when the page closes.
    if (video) {
      if (captured) {
        const videoFile = file.replace(/\.png$/, ".webm");
        await video
          .saveAs(videoFile)
          .then(() => (captured.video = videoFile))
          .catch((error) => captured.problems.push(`video not saved: ${error.message.split("\n")[0]}`));
      }
      await video.delete().catch(() => undefined);
    }
  }
}

// Compile a cold dev route before a recorded visit, so the video does not open on
// a blank page while the server compiles.
async function warmUp(context, route) {
  await context.request.get(new URL(route, base).toString(), { timeout: 180_000 }).catch(() => undefined);
}

async function capture(browser, storageState, viewportName, theme) {
  const context = await browser.newContext({
    ...VIEWPORTS[viewportName],
    deviceScaleFactor: options.hidpi ? 2 : 1,
    storageState,
    colorScheme: theme,
    reducedMotion: "reduce",
    locale: "id-ID",
    timezoneId: "Asia/Jakarta",
    serviceWorkers: "block",
    ...(options.video ? { recordVideo: { dir: videoDir, size: VIEWPORTS[viewportName].viewport } } : {}),
  });
  await context.addInitScript((value) => {
    try {
      localStorage.setItem("theme", value);
    } catch {}
  }, theme);

  const results = [];
  try {
    for (const route of routes) {
      if (options.video) await warmUp(context, route);
      let result = await shootRoute(context, route, viewportName, theme);
      if (result.connectionLost) {
        console.log(`  … ${base} stopped answering (the dev server restarts after an out-of-memory kill); waiting`);
        if (!(await waitForServer())) {
          throw new Error(`${base} did not come back within 3 minutes`);
        }
        result = await shootRoute(context, route, viewportName, theme);
      }
      results.push(result);
      console.log(`${result.file ? "✓" : "✗"} ${route} [${viewportName}, ${theme}]${result.file ? ` → ${result.file}` : ""}`);
      if (result.video) console.log(`  video → ${result.video}`);
      for (const problem of [...new Set(result.problems)].slice(0, 8)) console.log(`    ! ${problem}`);
    }
  } finally {
    await context.close();
  }
  return results;
}

// Keep screenshot runs out of product analytics. Resolver rules leave the HTTP
// cache on, unlike request interception.
const launchArgs = ["--host-resolver-rules=MAP *.posthog.com ~NOTFOUND, MAP posthog.com ~NOTFOUND"];
const browser = await chromium
  .launch(
    process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH, headless: true, args: launchArgs }
      : { channel: "chrome", headless: true, args: launchArgs },
  )
  .catch((error) => fail(`Could not start Chrome (${error.message.split("\n")[0]}). Set CHROME_PATH.`));

let failed = 0;
try {
  const storageState = await authenticatedState(browser);
  await mkdir(outDir, { recursive: true });
  if (options.video) videoDir = await mkdtemp(join(tmpdir(), "shot-video-"));
  for (const viewportName of viewports) {
    for (const theme of themes) {
      const results = await capture(browser, storageState, viewportName, theme);
      failed += results.filter((result) => !result.file).length;
    }
  }
} finally {
  await browser.close();
  if (videoDir) await rm(videoDir, { recursive: true, force: true });
}
console.log(`\nScreenshots: ${outDir}`);
process.exit(failed > 0 ? 1 : 0);
