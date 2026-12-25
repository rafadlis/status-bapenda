# UI runs and video tutorials

The same setup SAPADA uses, adapted to this app: a script plays a flow in Chrome,
first as a fast check, then as a narrated recording, and a kit builder prepares the
YouTube upload. What makes this app's videos its own (background photo, narrator,
thumbnail) is in `scripts/video/brand.mjs` and `scripts/video/thumbnail.mjs`.
Every Bapenda app has a different background, voice and thumbnail design: do not
copy another app's.

| Command | Does |
| --- | --- |
| `bun run shot <routes>` | screenshots of a running instance |
| `bun run video:tutorial <script.json> --plain` | plays the flow fast and fails on the first broken step |
| `bun run video:tutorial <script.json>` | records it: MP4, `.srt`, `timeline.json`, `contact.png` |
| `bun run video:tutorial --voices [search]` | lists the ElevenLabs voices |
| `bun run video:frame <in.webm> <out.mp4>` | frames any recording on the app's background |
| `bun run video:youtube-kit <series.json> --out <dir>` | thumbnail, title, description, tags, `UPLOAD.md` |

Run them on a render machine (srv10) against a studio: a checkout with its own
database, fictional accounts and stubs for outside services. Never record production
data or point a studio at production. Needs Google Chrome, ffmpeg, ffprobe and
Playwright's ffmpeg (`bunx playwright-core install ffmpeg`).

This app's studio is `~/tutorial-studios/status-bapenda` on srv10 (its `README.md` explains
the parts). The app only talks to Neon over HTTPS, so the studio answers those requests from
a local Postgres database filled with fictional checks and incidents.

## Dev home

`~/.cache/<app>-dev`, or `TUTORIAL_DEV_HOME`, outside the repository, files `chmod 600`:

- `accounts.json`: `{"default": {"email", "password", "totpSecret"}, "admin": {…}}`, fictional.
- `elevenlabs.json`: `{"apiKey": "…"}`. The voice comes from `brand.mjs`.
- `berkas/`: files that upload steps attach, marked CONTOH.
- `persiapan/<name>` (`chmod 700`): returns the test data to the state a script starts
  from; runs before every run, with `TUTORIAL_APP_BASE` set. For an app without
  password sign-in (`auth.mode: "state"`) it also writes the Playwright storage state of a
  fictional session to `screenshot-auth/<host>.json` (`<host>-<account>.json` for others).

## Scripts

JSON, checked by `scripts/video/script.ts`: `start`, `account`, `signedIn`, `persiapan`,
`warm`, `blur` and `steps`, each with `say` (Indonesian narration, with Eleven v4 audio tags
such as `[warm, friendly]`) and `actions` (`goto`, `click`, `point`, `type`, `press`,
`select`, `upload`, `scroll`, `waitFor`, `waitForUrl`, `cursor`, `pause`). Example:
`scripts/video/status-01-cek-gangguan.json`. A step's line and actions start together and the
next step waits for both. A plain run scrolls to a `point` target without hovering, so it cannot check a tooltip:
look for it in `contact.png`.

List every identity number the page shows in `blur`: YouTube removes videos that show
them, even fictional ones. Never narrate a password or code. All apps share one
ElevenLabs quota, so finish the plain run and proofread the text before recording;
lines are cached, and only changed lines (and their neighbours) are paid for again.

## Publishing

Look at `contact.png` and `semua-thumbnail.png` before handing a kit back. Video files never
go in the repository. Upload to YouTube only on the owner's OK, following the kit's
`UPLOAD.md`.

The status page links to the video from the legend above the bars. YouTube cannot replace a
video in place, so after uploading a new version change the address in
`components/status-video-link.tsx`.
