// Spoken narration for tutorial videos, made with the ElevenLabs text-to-speech
// API and cached on disk, so re-recording a tutorial only pays for lines that
// changed. Each line comes back as an MP3 plus the start and end time of every
// character, which tutorial.mjs uses to pace the recording and to time captions.
// See "Narrated tutorials" in docs/video-tutorial.md.
//
// Settings come from <dev home>/elevenlabs.json ({ "apiKey", "voiceId", "modelId",
// "voiceSettings" }) or ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID and
// ELEVENLABS_MODEL_ID, which win. A tutorial's own voice settings win over both.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const API = "https://api.elevenlabs.io";
// Eleven v4 speaks Indonesian; it and the other v2.5+ models get a language_code hint.
const DEFAULT_MODEL = "eleven_v4";
const LANGUAGE_HINT_MODELS = /^eleven_(flash_v2_5|v3|v4)/;

/** Reads the ElevenLabs settings; fails with a hint when the key is missing. */
export async function narrationSettings(devHome) {
  const file = join(devHome, "elevenlabs.json");
  const stored = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : {};
  const settings = {
    apiKey: process.env.ELEVENLABS_API_KEY ?? stored.apiKey,
    voiceId: process.env.ELEVENLABS_VOICE_ID ?? stored.voiceId,
    modelId: process.env.ELEVENLABS_MODEL_ID ?? stored.modelId ?? DEFAULT_MODEL,
    voiceSettings: stored.voiceSettings ?? {},
  };
  if (!settings.apiKey) {
    throw new Error(`No ElevenLabs key. Put {"apiKey": "…", "voiceId": "…"} in ${file} (chmod 600) or set ELEVENLABS_API_KEY.`);
  }
  return settings;
}

/** Lists voices that can speak Indonesian (or match `search`), for choosing a voiceId. */
export async function listVoices({ apiKey }, search) {
  const voices = [];
  let token = null;
  do {
    const url = new URL("/v2/voices", API);
    url.searchParams.set("page_size", "100");
    if (search) url.searchParams.set("search", search);
    if (token) url.searchParams.set("next_page_token", token);
    const response = await fetch(url, { headers: { "xi-api-key": apiKey } });
    if (!response.ok) throw new Error(`ElevenLabs voices: HTTP ${response.status} ${await response.text()}`);
    const page = await response.json();
    voices.push(...page.voices);
    token = page.has_more ? page.next_page_token : null;
  } while (token);
  return voices.map((voice) => ({
    voiceId: voice.voice_id,
    name: voice.name,
    category: voice.category,
    languages: (voice.verified_languages ?? []).map((language) => language.language).filter(Boolean),
    labels: voice.labels ?? {},
  }));
}

/**
 * Returns `{ file, duration, alignment }` for one line of narration, from the
 * cache when the same text was already spoken with the same voice and settings.
 * `alignment` has `characters`, `starts` and `ends` (seconds) for captions.
 */
export async function speak(text, { settings, cacheDir, voice = {}, previousText, nextText }) {
  const voiceId = voice.voiceId ?? settings.voiceId;
  if (!voiceId) throw new Error('No ElevenLabs voice. Set "voiceId" in elevenlabs.json or ELEVENLABS_VOICE_ID; `pnpm video:tutorial --voices` lists them.');
  const modelId = voice.modelId ?? settings.modelId;
  const body = {
    text,
    model_id: modelId,
    voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1, ...settings.voiceSettings, ...voice.settings },
    // Neighbouring lines keep the intonation flowing across steps.
    ...(previousText ? { previous_text: previousText } : {}),
    ...(nextText ? { next_text: nextText } : {}),
    ...(LANGUAGE_HINT_MODELS.test(modelId) ? { language_code: voice.language ?? "id" } : {}),
  };
  const key = createHash("sha256").update(JSON.stringify({ voiceId, ...body })).digest("hex").slice(0, 24);
  const file = join(cacheDir, `${key}.mp3`);
  const meta = join(cacheDir, `${key}.json`);
  if (existsSync(file) && existsSync(meta)) return { file, ...JSON.parse(await readFile(meta, "utf8")) };

  const url = new URL(`/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`, API);
  url.searchParams.set("output_format", "mp3_44100_128");
  let response;
  for (let attempt = 1; ; attempt += 1) {
    response = await fetch(url, {
      method: "POST",
      headers: { "xi-api-key": settings.apiKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    // 429: too many concurrent requests on the plan; wait and try again.
    if (response.status !== 429 || attempt === 4) break;
    await new Promise((done) => setTimeout(done, 2_000 * attempt));
  }
  if (!response.ok) throw new Error(`ElevenLabs text-to-speech: HTTP ${response.status} ${await response.text()}`);
  const result = await response.json();
  const source = result.alignment ?? result.normalized_alignment;
  const alignment = source
    ? { characters: source.characters, starts: source.character_start_times_seconds, ends: source.character_end_times_seconds }
    : null;
  const audio = Buffer.from(result.audio_base64, "base64");
  const duration = alignment?.ends.at(-1) ?? null;

  await mkdir(cacheDir, { recursive: true });
  await writeFile(`${file}.part`, audio);
  await rename(`${file}.part`, file);
  await writeFile(meta, JSON.stringify({ text, voiceId, modelId, duration, alignment }));
  return { file, text, voiceId, modelId, duration, alignment };
}
