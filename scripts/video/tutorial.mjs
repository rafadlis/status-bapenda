#!/usr/bin/env node
// Records a narrated video tutorial from a script file (JSON, the format in
// scripts/video/script.ts). See docs/video-tutorial.md.
//
//   pnpm video:tutorial scripts/video/status-01-cek-gangguan.json --plain
//   pnpm video:tutorial scripts/video/status-01-cek-gangguan.json
//   pnpm video:tutorial --voices
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import brand from "./brand.mjs";
import { listVoices, narrationSettings } from "./narration.mjs";
import { checkTutorial, readScriptFile, recordTutorial, srtTime, TutorialStepError } from "./tutorial-engine.mjs";

const HELP = `Usage: pnpm video:tutorial <script.json> [options]
       pnpm video:tutorial --voices [search]

Options
  --plain              Run the steps fast, without recording or narration, to check
                       the flow before paying for a recording (no ElevenLabs key needed)
  --base <url>         App origin (default TUTORIAL_SHOT_BASE or http://localhost:3000)
  --out <dir>          Output folder (default <dev home>/videos/<name>-<time>)
  --background <bg>    Background for video:frame (default: the app's own, brand.mjs)
  --title <text>       Address bar text (default host and start path)
  --voices             List ElevenLabs voices, optionally matching a search, and exit
  -h, --help           Show this help

Environment
  TUTORIAL_DEV_HOME      Dev home with accounts.json (or account.json), elevenlabs.json
                       and berkas/ upload files (default ~/.cache/<app>-dev)
  ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID, ELEVENLABS_MODEL_ID override elevenlabs.json`;

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    plain: { type: "boolean", default: false },
    base: { type: "string", default: process.env.TUTORIAL_SHOT_BASE ?? "http://localhost:3000" },
    out: { type: "string" },
    background: { type: "string", default: brand.background },
    title: { type: "string" },
    voices: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

function fail(message) {
  console.error(`video:tutorial: ${message}`);
  process.exit(1);
}

const devHome = resolve(process.env.TUTORIAL_DEV_HOME ?? join(homedir(), ".cache", `${brand.key}-dev`));

if (options.help) {
  console.log(HELP);
  process.exit(0);
}
if (options.voices) {
  const settings = await narrationSettings(devHome).catch((error) => fail(error.message));
  const voices = await listVoices(settings, positionals[0]).catch((error) => fail(error.message));
  for (const voice of voices) {
    const labels = Object.values(voice.labels).filter(Boolean).join(", ");
    const speaksIndonesian = voice.languages.includes("id") ? " [id]" : "";
    console.log(`${voice.voiceId}  ${voice.name} (${voice.category})${speaksIndonesian}${labels ? `  ${labels}` : ""}`);
  }
  process.exit(0);
}
if (positionals.length !== 1) {
  console.log(HELP);
  process.exit(1);
}

const scriptFile = resolve(positionals[0]);
if (!existsSync(scriptFile)) fail(`no script at ${scriptFile}`);
const script = await readScriptFile(scriptFile).catch((error) => fail(error.message));
const name = basename(scriptFile).replace(/\.json$/, "");
const base = new URL(options.base).origin;
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const outDir = resolve(options.out ?? join(devHome, "videos", `${name}-${stamp}`));

try {
  if (options.plain) {
    const { steps } = await checkTutorial(script, { base, devHome, outDir });
    console.log(`plain run passed: ${steps} steps`);
  } else {
    const result = await recordTutorial(script, { name, base, devHome, outDir, background: options.background, title: options.title });
    console.log(`\n${result.mp4} (${result.seconds.toFixed(1)} s)\n${result.srt}`);
    if (result.contact) console.log(`${result.contact} (one frame every ${result.every} s)`);
    console.log("");
    for (const step of result.steps) {
      const note = step.silentSeconds > 2 ? `  ${step.silentSeconds.toFixed(1)} s silent: say more or shorten the step` : "";
      console.log(`${srtTime(step.at).slice(3, 11)}  step ${step.step}  voice ${step.voiceSeconds.toFixed(1)} s  action ${step.actionSeconds.toFixed(1)} s${note}`);
    }
  }
} catch (error) {
  if (error instanceof TutorialStepError) {
    console.error(`video:tutorial: ${error.message}${error.screenshot ? `\nscreenshot: ${error.screenshot}` : ""}`);
    if (!options.plain) console.error("The plain run passed? Then the flow is flaky. Partial video: raw.webm");
    process.exit(1);
  }
  fail(error.message);
}
