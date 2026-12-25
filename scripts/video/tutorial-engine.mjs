// Plays a tutorial script (scripts/video/script.ts) in Chrome: a quick
// check run without camera or voice, or a narrated recording. The narration is
// made first (ElevenLabs, cached), so every step is held on screen until its line
// has been spoken; then the recording is framed like `pnpm video:frame`, the
// narration is laid under it at the moment each step began, and captions are
// written as an .srt file next to the MP4. Used by `video:tutorial`. See "Narrated tutorials" in docs/video-tutorial.md.
import { createHmac } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { tutorialScriptSchema, withoutAudioTags } from "./script.ts";
import brand from "./brand.mjs";
import { narrationSettings, speak } from "./narration.mjs";
import { click, glide, installCursor, moveTo, recordingOptions, scroll, scrollTo } from "./record.mjs";

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The app URL for a script path; a path that resolves elsewhere is refused. */
export function appUrl(path, base) {
  const url = new URL(path, base);
  if (!path.startsWith("/") || /[\\\s]/.test(path) || url.origin !== new URL(base).origin) {
    throw new Error(`${path} is not a path in ${new URL(base).origin}`);
  }
  return url.href;
}

/** A step that failed; `screenshot` shows the page at that moment. */
export class TutorialStepError extends Error {
  constructor(step, cause, screenshot) {
    super(`step ${step} failed: ${String(cause?.message ?? cause).split("\n")[0]}`);
    this.step = step;
    this.screenshot = screenshot;
  }
}

/** Validates a script; throws a readable error listing every problem. */
export function parseScript(value) {
  const result = tutorialScriptSchema.safeParse(value);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `  ${issue.path.join(".") || "(script)"}: ${issue.message}`);
  throw new Error(`invalid tutorial script\n${problems.join("\n")}`);
}

export async function readScriptFile(file) {
  return parseScript(JSON.parse(await readFile(file, "utf8")));
}

// Test accounts live on the render machine only: <dev home>/accounts.json maps a
// key to {email, password, totpSecret}; the key "default" may also come from
// account.json or TUTORIAL_SHOT_* (the `pnpm shot` account).
export async function readAccount(devHome, key = "default") {
  if (key === "default" && process.env.TUTORIAL_SHOT_EMAIL && process.env.TUTORIAL_SHOT_PASSWORD) {
    return { email: process.env.TUTORIAL_SHOT_EMAIL, password: process.env.TUTORIAL_SHOT_PASSWORD, totpSecret: process.env.TUTORIAL_SHOT_TOTP_SECRET };
  }
  const accountsFile = join(devHome, "accounts.json");
  if (existsSync(accountsFile)) {
    const accounts = JSON.parse(await readFile(accountsFile, "utf8"));
    if (accounts[key]) return accounts[key];
  }
  if (key === "default" && existsSync(join(devHome, "account.json"))) return JSON.parse(await readFile(join(devHome, "account.json"), "utf8"));
  throw new Error(`no test account "${key}": add it to ${accountsFile} as {"${key}": {"email","password","totpSecret"}}`);
}

// better-auth keys HMAC-SHA1 with the stored secret string itself, not base32.
function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hash = createHmac("sha1", Buffer.from(secret.trim())).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

// A code typed near the end of its 30 s window may expire before it is sent.
// {mesin.<name>} types a value the render machine wrote moments ago to
// <dev home>/nilai/<name>, such as the WhatsApp code its gateway stub received.
// Like account values, it is typed only into the app under test.
async function machineValues(value, { page, base, devHome }) {
  if (new URL(page.url()).origin !== new URL(base).origin) throw new Error(`machine values are typed only on ${new URL(base).origin}`);
  let typed = value;
  for (const [placeholder, name] of value.matchAll(/\{mesin\.([a-z0-9-]{1,40})\}/g)) {
    const file = join(devHome, "nilai", name);
    if (!existsSync(file)) throw new Error(`{mesin.${name}} needs ${file} on the render machine`);
    typed = typed.replaceAll(placeholder, (await readFile(file, "utf8")).trim());
  }
  return typed;
}

async function freshTotp(secret) {
  if (!secret) throw new Error("the account has no totpSecret");
  const left = 30_000 - (Date.now() % 30_000);
  if (left < 8_000) await sleep(left + 300);
  return totp(secret);
}

async function ffprobeDuration(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).catch((error) => {
    throw new Error(error.code === "ENOENT" ? "needs ffmpeg and ffprobe (Ubuntu: sudo apt install ffmpeg)" : error.stderr || error.message);
  });
  return Number(stdout.trim());
}

function findIn(scope, find) {
  const exact = find.exact;
  let locator;
  if (find.role) locator = scope.getByRole(find.role, find.name ? { name: find.name, exact } : {});
  else if (find.label) locator = scope.getByLabel(find.label, { exact });
  else if (find.placeholder) locator = scope.getByPlaceholder(find.placeholder, { exact });
  else locator = scope.getByText(find.text, { exact });
  if (find.text && (find.role || find.label || find.placeholder)) locator = locator.filter({ hasText: find.text });
  return find.nth === undefined ? locator : locator.nth(find.nth);
}

/** The Playwright locator for a script target. */
export function locate(page, target) {
  const scope = target.within ? findIn(page, target.within) : page;
  let locator = findIn(scope, { ...target, nth: undefined });
  if (target.has) locator = locator.filter({ has: findIn(page, target.has) });
  return target.nth === undefined ? locator : locator.nth(target.nth);
}

async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  // Clicks before hydration are lost.
  await page.waitForFunction(() => Boolean(window.next), null, { timeout: 30_000 }).catch(() => undefined);
}

// A marker drawn over a map, such as the "Lokasi pencarian" dot of the place
// search, lets clicks pass through (pointer-events: none). Clicking it clicks
// the map at that spot, which is how a script selects a parcel there. The map
// may still be flying to the spot, so wait until the marker stops moving.
async function clickThrough(page, locator, recording) {
  await locator.waitFor();
  if (!(await locator.evaluate((element) => getComputedStyle(element).pointerEvents === "none"))) return false;
  let box = await locator.boundingBox();
  for (let check = 0; check < 40; check += 1) {
    await sleep(250);
    const next = await locator.boundingBox();
    const still = box && next && Math.abs(next.x - box.x) < 1 && Math.abs(next.y - box.y) < 1;
    box = next;
    if (still) break;
  }
  if (recording) {
    await moveTo(page, locator);
    await sleep(150);
  }
  box = await locator.boundingBox();
  if (!box) throw new Error("click: the element has no box (hidden or detached)");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  if (recording) await sleep(300);
  return true;
}

// A check run does not pause, so it can reach an element in the moment the page
// replaces it, such as a card redrawn with the server's data. Find it again.
async function scrollIntoView(locator) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await locator.scrollIntoViewIfNeeded();
    } catch (error) {
      if (attempt === 5 || !/not attached/i.test(error.message)) throw error;
      await sleep(200);
    }
  }
}

/**
 * Runs one action. While recording, moves glide and typing shows in the
 * keystroke pill; in a check run the same actions happen at once.
 */
async function act(action, { page, base, devHome, account, recording }) {
  const pointAt = (locator) => (recording ? moveTo(page, locator) : scrollIntoView(locator));
  const press = async (locator) => {
    if (await clickThrough(page, locator, recording)) return;
    return recording ? click(page, locator) : locator.click();
  };
  switch (action.do) {
    case "goto":
      await page.goto(appUrl(action.path, base), { waitUntil: "domcontentloaded" });
      return settle(page);
    case "click":
      return press(locate(page, action.target));
    case "point":
      return pointAt(locate(page, action.target));
    case "type": {
      if (action.target) await press(locate(page, action.target));
      if (action.clear) {
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("Backspace");
      }
      let value = action.text;
      if (value.includes("{akun.")) {
        // The test account's secrets are typed only into the app under test.
        if (new URL(page.url()).origin !== new URL(base).origin) throw new Error(`account values are typed only on ${new URL(base).origin}`);
        const details = await account();
        value = value.replaceAll("{akun.email}", details.email).replaceAll("{akun.password}", details.password);
        if (value.includes("{akun.totp}")) value = value.replaceAll("{akun.totp}", await freshTotp(details.totpSecret));
      }
      if (value.includes("{mesin.")) value = await machineValues(value, { page, base, devHome });
      return page.keyboard.type(value, { delay: recording ? (action.delay ?? 55) : 0 });
    }
    case "press":
      for (let time = 0; time < (action.times ?? 1); time += 1) {
        if (time > 0 && recording) await sleep(350);
        await page.keyboard.press(action.key);
      }
      return;
    case "select": {
      const control = locate(page, action.target);
      if ((await control.evaluate((element) => element.tagName)) === "SELECT") return control.selectOption({ label: action.option });
      await press(control);
      return press(page.getByRole("option", { name: action.option, exact: true }));
    }
    case "upload": {
      const control = locate(page, action.target);
      const file = join(devHome, "berkas", basename(action.file));
      if (!existsSync(file)) throw new Error(`upload needs ${file} on the render machine`);
      const isFileInput = await control.evaluate((element) => element instanceof HTMLInputElement && element.type === "file");
      if (isFileInput) return control.setInputFiles(file);
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), press(control)]);
      return chooser.setFiles(file);
    }
    case "scroll":
      if (action.to) return recording ? scrollTo(locate(page, action.to)) : scrollIntoView(locate(page, action.to));
      return recording ? scroll(page, action.by) : page.mouse.wheel(0, action.by);
    case "waitFor":
      return locate(page, action.target).waitFor({ state: action.state ?? "visible" });
    case "waitForUrl": {
      const matches = (url) => url.pathname === action.path || url.pathname.startsWith(`${action.path.replace(/\/$/, "")}/`) || `${url.pathname}${url.search}` === action.path;
      await page.waitForURL((url) => (action.leave ? !matches(url) : matches(url)), { waitUntil: "commit" });
      return settle(page);
    }
    case "cursor":
      return recording ? glide(page, action.x, action.y) : undefined;
    case "pause":
      // For the viewer only; a check run skips it.
      return recording ? sleep(action.ms) : undefined;
    default:
      throw new Error(`unknown action ${action.do}`);
  }
}

// A tutorial that changes data, such as submitting a kuasa or creating a ticket,
// would fail on its second run. The render machine returns that data to the
// state the script expects with a preparation of its own,
// <dev home>/persiapan/<name>, run before every run. The script only names it;
// the machine decides what it does.
export async function prepare(script, { base, devHome, log = () => {} }) {
  if (!script.persiapan) return;
  const file = join(devHome, "persiapan", basename(script.persiapan));
  if (!existsSync(file)) throw new Error(`preparation "${script.persiapan}" needs ${file} on the render machine`);
  const started = Date.now();
  await run(file, [], { env: { ...process.env, TUTORIAL_APP_BASE: base }, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 }).catch((error) => {
    const detail = String(error.stderr || error.message).trim().split("\n").at(-1);
    throw new Error(`preparation "${script.persiapan}" failed: ${detail}`);
  });
  log(`preparation "${script.persiapan}" done (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}

async function launch() {
  const args = ["--host-resolver-rules=MAP *.posthog.com ~NOTFOUND, MAP posthog.com ~NOTFOUND"];
  return chromium
    .launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, headless: true, args } : { channel: "chrome", headless: true, args })
    .catch((error) => {
      throw new Error(`could not start Chrome (${error.message.split("\n")[0]}); set CHROME_PATH`);
    });
}

// Sign in through the auth API before the camera rolls, and keep the session
// for the next run (the "default" file is the one `pnpm shot` uses).
async function signedInState(browser, { base, devHome, accountKey }) {
  const host = new URL(base).host.replace(/[^\w.-]/g, "_");
  const file = join(devHome, "screenshot-auth", accountKey === "default" ? `${host}.json` : `${host}-${accountKey}.json`);
  const context = await browser.newContext(existsSync(file) ? { storageState: file } : {});
  try {
    const hasSession = async () => {
      if (brand.auth.sessionPath === null) return true;
      const response = await context.request.get(`${base}${brand.auth.sessionPath ?? "/"}`, { timeout: 120_000 }).catch(() => null);
      return Boolean(response?.ok() && (await response.json().catch(() => null))?.user);
    };
    if (existsSync(file) && (await hasSession())) return file;
    // Apps without password sign-in (Google, SAPADA SSO): a preparation on the
    // render machine writes the session of a fictional account to this file.
    if (brand.auth.mode === "state") {
      if (existsSync(file) && brand.auth.sessionPath === null) return file;
      throw new Error(`no valid session for "${accountKey}" in ${file}: write it from the preparation`);
    }
    const account = await readAccount(devHome, accountKey);
    const headers = { Origin: base };
    const signIn = await context.request.post(`${base}/api/auth/sign-in/email`, { data: { email: account.email, password: account.password }, headers, timeout: 120_000 });
    const body = await signIn.json().catch(() => ({}));
    if (!signIn.ok()) throw new Error(`sign-in as "${accountKey}" failed (${signIn.status()}): ${body?.message ?? "no message"}`);
    if (body?.twoFactorRedirect) {
      const verify = await context.request.post(`${base}/api/auth/two-factor/verify-totp`, {
        data: { code: await freshTotp(account.totpSecret), trustDevice: true },
        headers,
        timeout: 60_000,
      });
      if (!verify.ok()) throw new Error(`two-step verification as "${accountKey}" failed (${verify.status()})`);
    }
    if (!(await hasSession())) throw new Error(`signed in as "${accountKey}", but the app reports no session`);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, JSON.stringify(await context.storageState()), { mode: 0o600 });
    return file;
  } finally {
    await context.close();
  }
}

async function newContext(browser, script, { base, devHome }, extra) {
  const storageState = script.signedIn ? await signedInState(browser, { base, devHome, accountKey: script.account }) : undefined;
  const context = await browser.newContext({
    viewport: { width: 1200, height: 640 },
    locale: "id-ID",
    timezoneId: "Asia/Jakarta",
    serviceWorkers: "block",
    ...extra,
    ...(storageState ? { storageState } : {}),
  });
  // Headless Chrome has no focused window, and an app may hide
  // itself from a window without focus. The
  // viewer's window has focus, so the recorder's does too.
  await context.addInitScript(() => {
    Document.prototype.hasFocus = () => true;
  });
  // The Next.js dev badge is noise in a tutorial.
  await context.addInitScript(() => {
    const hide = () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      (document.head ?? document.documentElement).append(style);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hide);
    else hide();
  });
  if (script.blur?.length) {
    // Identity data stays unreadable wherever the camera moves: blur the
    // element holding each listed text, and each image whose alt text is
    // listed (such as a KTP photo), as the page renders it.
    await context.addInitScript((texts) => {
      const wanted = new Set(texts);
      // The first digits of a listed text, as it is being typed.
      const isStart = (value) => value.length >= 4 && texts.some((text) => text.startsWith(value));
      const blurIn = (root) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const element = node.parentElement;
          if (!element) continue;
          const text = node.textContent.trim();
          // The keystroke display renders anew on every key.
          if (wanted.has(text) || (isStart(text) && element.closest("[data-video-keys]"))) element.style.filter = "blur(6px)";
        }
        for (const image of root.querySelectorAll("img[alt]")) {
          if (wanted.has(image.alt.trim())) image.style.filter = "blur(14px)";
        }
        // A field keeps its value after typing, also when it is filled or locked by the page.
        for (const field of document.querySelectorAll("input, textarea")) {
          if (wanted.has(field.value.trim())) field.style.filter = "blur(6px)";
        }
      };
      // A listed text being typed lives in the field's value, not in a text node.
      const blurField = ({ target }) => {
        if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
        target.style.filter = isStart(target.value.trim()) ? "blur(6px)" : "";
      };
      const start = () => {
        blurIn(document.body);
        document.addEventListener("input", blurField, true);
        new MutationObserver((changes) => {
          for (const change of changes) {
            const target = change.type === "characterData" ? change.target.parentElement : change.target;
            if (target) blurIn(target);
          }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
      else start();
    }, script.blur);
  }
  for (const path of script.warm ?? [script.start]) {
    // Compile each route before the camera rolls, so no step waits on the dev server.
    await context.request.get(appUrl(path, base), { timeout: 240_000 }).catch(() => undefined);
  }
  return context;
}

async function openStart(page, script, base) {
  await page.goto(appUrl(script.start, base), { waitUntil: "domcontentloaded" });
  await settle(page);
}

function actionContext(page, { base, devHome, script, recording }) {
  let cached;
  const account = async () => (cached ??= await readAccount(devHome, script.account));
  return { page, base, devHome, recording, account };
}

/**
 * Runs every step fast, without camera or narration, to check the flow before
 * paying for a recording. Throws TutorialStepError on the first failing step.
 */
export async function checkTutorial(script, { base, devHome, outDir, log = console.log }) {
  await mkdir(outDir, { recursive: true });
  await prepare(script, { base, devHome, log });
  const browser = await launch();
  const context = await newContext(browser, script, { base, devHome });
  const page = await context.newPage();
  page.setDefaultTimeout(script.timeoutMs ?? 60_000);
  const tools = actionContext(page, { base, devHome, script, recording: false });
  let index = 0;
  try {
    await openStart(page, script, base);
    for (index = 0; index < script.steps.length; index += 1) {
      const step = script.steps[index];
      const started = Date.now();
      for (const action of step.actions) await act(action, tools);
      log(`ok  step ${index + 1} (${((Date.now() - started) / 1000).toFixed(1)} s)${step.say ? `  ${withoutAudioTags(step.say).slice(0, 70)}` : ""}`);
    }
    return { steps: script.steps.length };
  } catch (error) {
    const screenshot = join(outDir, `failed-step-${index + 1}.png`);
    await page.screenshot({ path: screenshot }).catch(() => undefined);
    throw new TutorialStepError(index + 1, error, existsSync(screenshot) ? screenshot : undefined);
  } finally {
    await context.close();
    await browser.close();
  }
}

async function makeNarration(script, { devHome, log }) {
  const lines = script.steps.map((step) => step.say ?? null);
  if (!lines.some(Boolean)) return lines.map(() => null);
  const settings = await narrationSettings(devHome);
  const cacheDir = join(devHome, "narration");
  const voice = { ...brand.voice, ...script.voice };
  // The ElevenLabs quota is shared by every app: refuse a long script before paying.
  const characters = lines.reduce((sum, line) => sum + (line?.length ?? 0), 0);
  if (characters > brand.maxCharacters) throw new Error(`the narration has ${characters} characters; ${brand.maxCharacters} is the limit in brand.mjs`);
  log(`narration: ${characters} characters`);
  const clips = [];
  for (const [index, text] of lines.entries()) {
    if (!text) {
      clips.push(null);
      continue;
    }
    const clip = await speak(text, {
      settings,
      cacheDir,
      voice,
      previousText: lines.slice(0, index).filter(Boolean).at(-1),
      nextText: lines.slice(index + 1).find(Boolean),
    });
    // The MP3 may end in a little silence after the last character.
    clips.push({ ...clip, length: await ffprobeDuration(clip.file) });
    log(`voice step ${index + 1}: ${clips.at(-1).length.toFixed(1)} s`);
  }
  return clips;
}

async function recordedRun(script, clips, { base, devHome, outDir, log }) {
  await prepare(script, { base, devHome, log });
  const browser = await launch();
  const rawDir = join(outDir, "raw");
  await mkdir(rawDir, { recursive: true });
  const context = await newContext(browser, script, { base, devHome }, recordingOptions(rawDir));
  await installCursor(context);
  const page = await context.newPage();
  // The video starts with the page, so step times are measured from here.
  const origin = performance.now();
  const now = () => (performance.now() - origin) / 1000;
  page.setDefaultTimeout(script.timeoutMs ?? 120_000);
  const tools = actionContext(page, { base, devHome, script, recording: true });
  const timeline = [];
  let trimStart = 0;
  let index = 0;
  let failure = null;
  try {
    await openStart(page, script, base);
    await sleep(600);
    // Skip the blank page before the start route appeared.
    trimStart = Math.max(0, now() - 0.5);
    for (index = 0; index < script.steps.length; index += 1) {
      const step = script.steps[index];
      const clip = clips[index];
      const start = now();
      // The line is laid under the video from this moment, while the step acts.
      const actions = (async () => {
        for (const action of step.actions) await act(action, tools);
      })();
      const spoken = clip ? sleep(clip.length * 1000) : Promise.resolve();
      await actions;
      const actionEnd = now();
      await spoken;
      await sleep(step.pause ?? 400);
      timeline.push({ step: index + 1, say: step.say ?? null, start, actionSeconds: actionEnd - start, voiceSeconds: clip?.length ?? 0 });
    }
    await sleep(script.tailMs ?? 1_500);
  } catch (error) {
    failure = error;
    await page.screenshot({ path: join(outDir, `failed-step-${index + 1}.png`) }).catch(() => undefined);
  } finally {
    const video = page.video();
    await context.close();
    await video.saveAs(join(outDir, "raw.webm"));
    await video.delete();
    await browser.close();
    await rm(rawDir, { recursive: true, force: true });
  }
  if (failure) {
    const screenshot = join(outDir, `failed-step-${index + 1}.png`);
    throw new TutorialStepError(index + 1, failure, existsSync(screenshot) ? screenshot : undefined);
  }
  return { timeline, trimStart, end: now() };
}

// Every clip starts where its step started, after the trimmed lead-in.
async function mixNarration(clips, timeline, trimStart, file) {
  const placed = timeline.map((entry) => ({ entry, clip: clips[entry.step - 1] })).filter(({ clip }) => clip);
  if (placed.length === 0) return null;
  const inputs = placed.flatMap(({ clip }) => ["-i", clip.file]);
  const delays = placed.map(({ entry }, i) => `[${i}:a]aresample=44100,adelay=delays=${Math.round((entry.start - trimStart) * 1000)}:all=1[a${i}]`);
  const mix = `${placed.map((_, i) => `[a${i}]`).join("")}amix=inputs=${placed.length}:normalize=0:dropout_transition=0[out]`;
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", [...delays, mix].join(";"), "-map", "[out]", "-c:a", "pcm_s16le", file], {
    maxBuffer: 16 * 1024 * 1024,
  }).catch((error) => {
    throw new Error(error.stderr || error.message);
  });
  return file;
}

export function srtTime(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

// One cue per sentence, timed from the character timings ElevenLabs returned
// (which include the audio tags). A long sentence also breaks at a pause (comma
// or ellipsis), or failing that at a space, but never leaves a short tail.
function captions(clips, timeline, trimStart) {
  const cues = [];
  for (const entry of timeline) {
    const clip = clips[entry.step - 1];
    if (!clip) continue;
    const offset = entry.start - trimStart;
    const alignment = clip.alignment;
    if (!alignment) {
      cues.push({ from: offset, to: offset + clip.length, text: withoutAudioTags(clip.text) });
      continue;
    }
    const chars = alignment.characters;
    const tagged = [];
    for (let i = 0, inTag = false; i < chars.length; i += 1) {
      if (chars[i] === "[") inTag = true;
      tagged.push(inTag);
      if (chars[i] === "]") inTag = false;
    }
    const isSentenceEnd = (i) =>
      !tagged[i] && /[.!?]/.test(chars[i]) && chars[i + 1] !== "." && chars[i - 1] !== "." && (chars[i + 1] === undefined || chars[i + 1] === " ");
    const isPause = (i) => !tagged[i] && chars[i + 1] === " " && (/[,;:]/.test(chars[i]) || (chars[i] === "." && chars[i - 1] === "."));
    const visible = (from, to) => withoutAudioTags(chars.slice(from, to + 1).join("")).length;
    const restOfSentence = (i) => {
      let j = i + 1;
      while (j < chars.length - 1 && !isSentenceEnd(j)) j += 1;
      return visible(i + 1, j);
    };
    let first = 0;
    const flush = (last) => {
      const text = withoutAudioTags(chars.slice(first, last + 1).join(""));
      if (text) cues.push({ from: offset + alignment.starts[first], to: offset + alignment.ends[last], text });
      first = last + 1;
    };
    for (let i = 0; i < chars.length; i += 1) {
      if (i === chars.length - 1 || isSentenceEnd(i)) {
        flush(i);
        continue;
      }
      const shown = visible(first, i);
      const splitAtPause = isPause(i) && shown >= 25 && restOfSentence(i) >= 20;
      const splitAtSpace = !tagged[i] && chars[i] === " " && shown > 80 && restOfSentence(i) >= 20;
      if (splitAtPause || splitAtSpace) flush(i);
    }
  }
  return cues.map((cue, i) => `${i + 1}\n${srtTime(cue.from)} --> ${srtTime(cue.to)}\n${cue.text}\n`).join("\n");
}

/**
 * Records the narrated tutorial into outDir: <name>.mp4, <name>.srt,
 * timeline.json and contact.png (a contact sheet for checking without watching).
 */
export async function recordTutorial(script, { name, base, devHome, outDir, background = brand.background, title, log = console.log }) {
  await mkdir(outDir, { recursive: true });
  const clips = await makeNarration(script, { devHome, log });
  const { timeline, trimStart, end } = await recordedRun(script, clips, { base, devHome, outDir, log });
  const audio = await mixNarration(clips, timeline, trimStart, join(outDir, "narration.wav"));
  const mp4 = join(outDir, `${name}.mp4`);
  await run(
    process.execPath,
    [
      join(here, "frame.mjs"),
      join(outDir, "raw.webm"),
      mp4,
      "--title", title ?? `${new URL(base).host}${script.start}`,
      "--background", background,
      "--start", trimStart.toFixed(3),
      ...(audio ? ["--audio", audio] : []),
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  ).catch((error) => {
    throw new Error(error.stderr || error.message);
  });
  const srt = join(outDir, `${name}.srt`);
  await writeFile(srt, captions(clips, timeline, trimStart));
  await writeFile(join(outDir, "timeline.json"), JSON.stringify({ trimStart, end, timeline }, null, 2));

  // Agents can't watch video: a contact sheet of about 30 frames shows the flow.
  const seconds = end - trimStart;
  const every = Math.max(2, Math.ceil(seconds / 30));
  const contact = join(outDir, "contact.png");
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", mp4, "-vf", `fps=1/${every},scale=480:-1,tile=6x5`, "-frames:v", "1", contact]).catch((error) =>
    log(`contact sheet failed: ${error.stderr || error.message}`),
  );
  const steps = timeline.map((entry) => ({
    step: entry.step,
    at: entry.start - trimStart,
    voiceSeconds: entry.voiceSeconds,
    actionSeconds: entry.actionSeconds,
    // A step that acts far longer than its line leaves the viewer in silence.
    silentSeconds: entry.voiceSeconds ? Math.max(0, entry.actionSeconds - entry.voiceSeconds) : 0,
  }));
  return { mp4, srt, contact: existsSync(contact) ? contact : null, seconds, every, steps };
}
