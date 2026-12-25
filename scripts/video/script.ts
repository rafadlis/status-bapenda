// The script of a narrated video tutorial: what is said, and what the recorder
// does on screen while it is said. A script is data, never code: the recorder
// (scripts/video/tutorial-engine.mjs) only knows the actions listed here, so a
// script stored in the database cannot run anything else on the render server.
//
// Imported by the app (editor, API) and by the Node recorder on the render
// server, so this file uses only zod and erasable TypeScript.
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);

// An app path, never another origin: "/login", "/fiskus/x?tab=y". Browsers read
// "\\" as "/", so "/\\example.com" would leave the app; the worker types the test
// account's password, so the path must resolve on the app's own origin.
const SAME_ORIGIN_PROBE = "https://app.invalid";
export function isAppPath(value: string) {
  if (!value.startsWith("/") || /[\\\s]/.test(value)) return false;
  try {
    return new URL(value, SAME_ORIGIN_PROBE).origin === SAME_ORIGIN_PROBE;
  } catch {
    return false;
  }
}
const appPath = text(500).refine(isAppPath, "Awali dengan /, misalnya /login, tanpa spasi atau garis miring terbalik.");

/** How to find a control, the way a person names it: by role and visible name. */
const findFields = {
  role: text(40).optional(),
  name: text(200).optional(),
  label: text(200).optional(),
  placeholder: text(200).optional(),
  text: text(200).optional(),
  exact: z.boolean().optional(),
  nth: z.number().int().min(0).max(50).optional(),
};

type FindBy = { role?: string; name?: string; label?: string; placeholder?: string; text?: string };
const namesSomething = (value: FindBy) => Boolean(value.role || value.label || value.placeholder || value.text);
const nameNeedsRole = (value: FindBy) => !value.name || Boolean(value.role);

const findBy = z
  .strictObject(findFields)
  .refine(namesSomething, "Isi peran, label, placeholder atau teks.")
  .refine(nameNeedsRole, "Nama dipakai bersama peran.");

export const tutorialTargetSchema = z
  .strictObject({
    ...findFields,
    /** Only a control inside this one, for example the open dialog. */
    within: findBy.optional(),
    /** Only one that contains this, for example the dialog with a "Verifikasi" button. */
    has: findBy.optional(),
  })
  .refine(namesSomething, "Isi peran, label, placeholder atau teks.")
  .refine(nameNeedsRole, "Nama dipakai bersama peran.");

// Typed text may use the signed-in account's values, which never appear in the
// script itself.
export const ACCOUNT_PLACEHOLDERS = ["{akun.email}", "{akun.password}", "{akun.totp}"] as const;
// {mesin.<name>} types a value the render machine writes during the run to
// <dev home>/nilai/<name>, such as a WhatsApp code caught by its gateway stub.

// An upload comes from the render machine's berkas/ folder, named without a path:
// ktp.jpg, dokumen.pdf, surat-kuasa.pdf. The machine holds the files.
export const UPLOAD_FILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,60}\.(pdf|jpg|jpeg|png)$/;
const uploadFile = z.string().regex(UPLOAD_FILE_PATTERN, "Tulis nama berkas di folder berkas/ mesin perender, misalnya ktp.jpg atau surat-kuasa.pdf.");

export const tutorialActionSchema = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("goto"), path: appPath }),
  z.strictObject({ do: z.literal("click"), target: tutorialTargetSchema }),
  z.strictObject({ do: z.literal("point"), target: tutorialTargetSchema }),
  z
    .strictObject({
      do: z.literal("type"),
      target: tutorialTargetSchema.optional(),
      text: text(2_000),
      clear: z.boolean().optional(),
      delay: z.number().int().min(0).max(400).optional(),
    }),
  z.strictObject({ do: z.literal("press"), key: text(40), times: z.number().int().min(1).max(20).optional() }),
  z.strictObject({ do: z.literal("select"), target: tutorialTargetSchema, option: text(200) }),
  z.strictObject({ do: z.literal("upload"), target: tutorialTargetSchema, file: uploadFile }),
  z
    .strictObject({ do: z.literal("scroll"), by: z.number().int().min(-5_000).max(5_000).optional(), to: tutorialTargetSchema.optional() })
    .refine((value) => (value.by === undefined) !== (value.to === undefined), "Isi jarak atau tujuan gulir, salah satu."),
  z.strictObject({ do: z.literal("waitFor"), target: tutorialTargetSchema, state: z.enum(["visible", "hidden"]).optional() }),
  z.strictObject({ do: z.literal("waitForUrl"), path: appPath, leave: z.boolean().optional() }),
  z.strictObject({ do: z.literal("cursor"), x: z.number().int().min(0).max(1_200), y: z.number().int().min(0).max(640) }),
  z.strictObject({ do: z.literal("pause"), ms: z.number().int().min(0).max(10_000) }),
]);

export const tutorialStepSchema = z
  .strictObject({
    /** Spoken while the actions run; bracketed audio tags direct the voice. */
    say: text(1_500).optional(),
    actions: z.array(tutorialActionSchema).max(40).default([]),
    /** Extra quiet time after the line, in milliseconds. */
    pause: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((step) => step.say || step.actions.length > 0, "Langkah butuh narasi atau aksi.");

export const tutorialScriptSchema = z
  .strictObject({
    version: z.literal(1),
    start: appPath,
    /** Key of the test account on the render server ("default", "admin", ...). */
    account: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .default("default"),
    /** Sign in before the camera rolls. */
    signedIn: z.boolean().default(false),
    /**
     * A preparation on the render server, <dev home>/persiapan/<name>, run before
     * every run. A tutorial that changes data (submits a kuasa, creates a ticket)
     * needs it to start from the same state each time. The script only names it.
     */
    persiapan: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/, "Nama persiapan hanya huruf kecil, angka dan tanda hubung.")
      .optional(),
    /** Routes compiled before recording so no step waits on the server. */
    warm: z.array(appPath).max(10).optional(),
    /**
     * Exact texts blurred wherever the page shows them, such as a NIK in an
     * admin table, and the alt texts of images to blur, such as "Foto KTP":
     * YouTube removes videos showing identity data, even fictional ones.
     */
    blur: z.array(z.string().trim().min(4).max(100)).max(20).optional(),
    voice: z
      .strictObject({
        voiceId: z.string().regex(/^\w{10,40}$/).optional(),
        language: z.string().regex(/^[a-z]{2}$/).optional(),
        settings: z
          .strictObject({
            stability: z.number().min(0).max(1).optional(),
            similarity_boost: z.number().min(0).max(1).optional(),
            style: z.number().min(0).max(1).optional(),
            speed: z.number().min(0.7).max(1.2).optional(),
          })
          .optional(),
      })
      .optional(),
    timeoutMs: z.number().int().min(5_000).max(300_000).optional(),
    tailMs: z.number().int().min(0).max(10_000).optional(),
    steps: z.array(tutorialStepSchema).min(1).max(60),
  });

export type TutorialTarget = z.infer<typeof tutorialTargetSchema>;
export type TutorialAction = z.infer<typeof tutorialActionSchema>;
export type TutorialStep = z.infer<typeof tutorialStepSchema>;
export type TutorialScript = z.infer<typeof tutorialScriptSchema>;

/** Audio tags direct the voice and are not spoken, so captions leave them out. */
export function withoutAudioTags(value: string): string {
  return value.replace(/\[[^\]]*\]/g, " ").replace(/\s{2,}/g, " ").trim();
}
