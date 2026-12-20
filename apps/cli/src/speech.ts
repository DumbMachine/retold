import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { agentDirectory, listFeedSources, readFeed } from "./feeds.ts";
import { recordingIdentity, speechText, SPOKEN_LIMIT, type Voice } from "./tts.ts";

const RETENTION_LIMIT = 3650;
const MIN_AUDIO_BYTES = 44;
/** Room for the longest text that can be spoken. The voice makes about a thousand bytes of mp3 a character. */
export const MAX_SPEECH_BYTES = SPOKEN_LIMIT * 1_500;
const AUDIO_NAME = /^[a-f0-9]{64}\.(?:wav|mp3)$/;
const PARTIAL_NAME = /^[a-f0-9]{64}\.(?:wav|mp3)\.partial$/;

// What is recorded before anyone presses play. Off records nothing ahead.
// Today records what has been kept for Today. All records every current article.
export type AheadMode = "off" | "today" | "all";

export interface SpeechLibrary {
  readonly auto: boolean;
  readonly ahead: AheadMode;
  readonly retentionDays: number;
  readonly directory: string;
  readonly model: string;
  readonly voice: string;
  readonly count: number;
  readonly bytes: number;
}

interface StoredSettings {
  readonly auto: boolean;
  readonly ahead: AheadMode;
  readonly retentionDays: number;
  readonly directory: string;
  readonly model: string;
  readonly voice: string;
}

const DEFAULT_MODEL = "mlx-community/Kokoro-82M-bf16";
const DEFAULT_VOICE = "af_heart";

export class SpeechError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SpeechError";
    this.status = status;
  }
}

let chain: Promise<unknown> = Promise.resolve();

export function speechLibrary(root = agentDirectory()): Promise<SpeechLibrary> {
  return settle(() => libraryUnlocked(root));
}

export async function resolveVoice(root = agentDirectory()): Promise<Voice> {
  const settings = await readSettings(root);
  return { model: settings.model, voice: settings.voice };
}

export function updateSpeechSettings(input: unknown, root = agentDirectory()): Promise<SpeechLibrary> {
  return settle(async () => {
    const settings = parseSettings(input);
    try {
      await mkdir(settings.directory, { recursive: true });
    } catch (error: unknown) {
      const detail = error instanceof Error && error.message ? error.message : "could not create it";
      throw new SpeechError(`Could not use that audio folder: ${detail}`, 400);
    }
    await writeSettings(settings, root);
    await pruneUnlocked(Date.now(), root);
    return libraryUnlocked(root);
  });
}

export function saveSpeech(
  text: string,
  bytes: Uint8Array,
  type: string,
  root = agentDirectory(),
): Promise<void> {
  return settle(async () => {
    const spoken = speechText(text);
    const ext = audioExtension(type);
    if (!ext) throw new SpeechError("Saved speech must be a wav or mp3 file.", 415);
    if (bytes.byteLength < MIN_AUDIO_BYTES) throw new SpeechError("That audio file is empty.", 400);
    if (bytes.byteLength > MAX_SPEECH_BYTES) throw new SpeechError("That audio file is too large.", 413);
    const settings = await readSettings(root);
    await mkdir(settings.directory, { recursive: true });
    const hash = speechHash(spoken, settings);
    const file = path.join(settings.directory, `${hash}.${ext}`);
    const partial = `${file}.partial`;
    await writeFile(partial, bytes, { mode: 0o600 });
    await rename(partial, file);
    await rm(path.join(settings.directory, `${hash}.${ext === "wav" ? "mp3" : "wav"}`), { force: true });
  });
}

export function dropSpeech(text: string, root = agentDirectory()): Promise<void> {
  return settle(async () => {
    const settings = await readSettings(root);
    const spoken = speechText(text);
    const hash = speechHash(spoken, settings);
    const directory = settings.directory;
    await rm(path.join(directory, `${hash}.wav`), { force: true });
    await rm(path.join(directory, `${hash}.mp3`), { force: true });
    await rm(path.join(directory, `${hash}.wav.partial`), { force: true });
    await rm(path.join(directory, `${hash}.mp3.partial`), { force: true });
  });
}

export async function findSpeech(
  text: string,
  root = agentDirectory(),
): Promise<{ readonly file: string; readonly type: string } | undefined> {
  const settings = await readSettings(root);
  const spoken = speechText(text);
  const hash = speechHash(spoken, settings);
  const directory = settings.directory;
  for (const ext of ["wav", "mp3"] as const) {
    const file = path.join(directory, `${hash}.${ext}`);
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size < MIN_AUDIO_BYTES) continue;
    } catch (error: unknown) {
      if (isNotFound(error)) continue;
      throw error;
    }
    return { file, type: ext === "wav" ? "audio/wav" : "audio/mpeg" };
  }
  return undefined;
}

// A saved recording by its file name, for the address the player is given.
export async function speechFile(name: string, root = agentDirectory()): Promise<{ readonly file: string; readonly type: string } | undefined> {
  if (!AUDIO_NAME.test(name)) return undefined;
  const settings = await readSettings(root);
  const file = path.join(settings.directory, name);
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size < MIN_AUDIO_BYTES) return undefined;
  } catch {
    return undefined;
  }
  return { file, type: name.endsWith(".wav") ? "audio/wav" : "audio/mpeg" };
}

export async function preparesAhead(root = agentDirectory()): Promise<boolean> {
  return (await readSettings(root)).ahead === "all";
}

export function pruneSpeech(now = Date.now(), root = agentDirectory()): Promise<number> {
  return settle(() => pruneUnlocked(now, root));
}

export interface PendingSpeechItem {
  readonly title: string;
  readonly feed: string;
  readonly spoken: string;
}

// Article text currently in the library that does not have a saved recording yet.
export async function pendingSpeech(root = agentDirectory()): Promise<readonly PendingSpeechItem[]> {
  const sources = await listFeedSources();
  const documents = await Promise.all(
    sources.map(async (source) => {
      try {
        return await readFeed(source.id);
      } catch {
        return undefined;
      }
    }),
  );
  const items: PendingSpeechItem[] = [];
  const seen = new Set<string>();
  for (const document of documents) {
    if (!document) continue;
    for (const item of document.items) {
      let spoken: string;
      try {
        spoken = speechText(item.body?.trim() ? item.body : item.title);
      } catch {
        continue;
      }
      if (seen.has(spoken)) continue;
      seen.add(spoken);
      if (await findSpeech(spoken, root)) continue;
      const title = item.title.trim() || "Untitled";
      items.push({ title, feed: document.name, spoken });
    }
  }
  return items;
}

function settle<T>(run: () => Promise<T>): Promise<T> {
  const result = chain.then(run, run);
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function libraryUnlocked(root: string): Promise<SpeechLibrary> {
  const settings = await readSettings(root);
  const usage = await usageOf(settings.directory);
  return {
    auto: settings.ahead === "all",
    ahead: settings.ahead,
    retentionDays: settings.retentionDays,
    directory: settings.directory,
    model: settings.model,
    voice: settings.voice,
    count: usage.count,
    bytes: usage.bytes,
  };
}

async function pruneUnlocked(now: number, root: string): Promise<number> {
  const settings = await readSettings(root);
  if (settings.retentionDays <= 0) return 0;
  const cutoff = now - settings.retentionDays * 24 * 60 * 60 * 1000;
  let names: string[];
  try {
    names = await readdir(settings.directory);
  } catch (error: unknown) {
    if (isNotFound(error)) return 0;
    throw error;
  }
  let removed = 0;
  for (const name of names) {
    const audio = AUDIO_NAME.test(name);
    const partial = PARTIAL_NAME.test(name);
    if (!audio && !partial) continue;
    const file = path.join(settings.directory, name);
    let info;
    try {
      info = await stat(file);
    } catch (error: unknown) {
      if (isNotFound(error)) continue;
      throw error;
    }
    if (!info.isFile() || info.mtimeMs >= cutoff) continue;
    await rm(file, { force: true });
    removed += 1;
  }
  return removed;
}

async function usageOf(directory: string): Promise<{ readonly count: number; readonly bytes: number }> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch (error: unknown) {
    if (isNotFound(error)) return { count: 0, bytes: 0 };
    throw error;
  }
  let count = 0;
  let bytes = 0;
  for (const name of names) {
    if (!AUDIO_NAME.test(name)) continue;
    try {
      const info = await stat(path.join(directory, name));
      if (!info.isFile() || info.size < MIN_AUDIO_BYTES) continue;
      count += 1;
      bytes += info.size;
    } catch (error: unknown) {
      if (isNotFound(error)) continue;
      throw error;
    }
  }
  return { count, bytes };
}

function parseSettings(input: unknown): StoredSettings {
  if (!isRecord(input)) throw new SpeechError("Expected speech settings.", 400);
  const ahead = aheadFrom(input.ahead, input.auto);
  if (typeof input.retentionDays !== "number" || !Number.isInteger(input.retentionDays)) {
    throw new SpeechError("Retention is a whole number of days.", 400);
  }
  if (input.retentionDays < 0 || input.retentionDays > RETENTION_LIMIT) {
    throw new SpeechError(`Keep audio for between 0 and ${RETENTION_LIMIT} days. 0 keeps it.`, 400);
  }
  if (typeof input.directory !== "string") throw new SpeechError("Choose an audio folder.", 400);
  return {
    auto: ahead === "all",
    ahead,
    retentionDays: input.retentionDays,
    directory: requireDirectory(input.directory),
    model: input.model === undefined ? DEFAULT_MODEL : plainField(input.model, "model", 200),
    voice: input.voice === undefined ? DEFAULT_VOICE : plainField(input.voice, "voice", 80),
  };
}

function isAheadMode(value: unknown): value is AheadMode {
  return value === "off" || value === "today" || value === "all";
}

// Older pages send only the switch, which meant every article or nothing.
function aheadFrom(value: unknown, auto: unknown): AheadMode {
  if (isAheadMode(value)) return value;
  if (value !== undefined) throw new SpeechError("Choose what to record ahead: off, today, or all.", 400);
  if (typeof auto !== "boolean") throw new SpeechError("Say what should be recorded ahead.", 400);
  return auto ? "all" : "off";
}

function requireDirectory(value: string): string {
  if (!isUsableDirectory(value)) {
    throw new SpeechError("The audio folder has to be a full path, and not the top of the disk.", 400);
  }
  return path.resolve(value.trim());
}

function defaultSettings(root: string): StoredSettings {
  return {
    auto: false,
    ahead: "off",
    retentionDays: 30,
    directory: path.join(root, "speech"),
    model: DEFAULT_MODEL,
    voice: DEFAULT_VOICE,
  };
}

async function readSettings(root: string): Promise<StoredSettings> {
  const defaults = defaultSettings(root);
  try {
    const parsed = JSON.parse(await readFile(settingsPath(root), "utf8")) as unknown;
    if (!isRecord(parsed)) return defaults;
    // Earlier versions kept the model and voice under "local", beside other kinds of voice.
    const earlier = isRecord(parsed.local) ? parsed.local : {};
    const ahead: AheadMode = isAheadMode(parsed.ahead) ? parsed.ahead : parsed.auto === true ? "all" : "off";
    return {
      auto: ahead === "all",
      ahead,
      retentionDays: validDays(parsed.retentionDays) ? parsed.retentionDays : defaults.retentionDays,
      directory: typeof parsed.directory === "string" && isUsableDirectory(parsed.directory) ? path.resolve(parsed.directory.trim()) : defaults.directory,
      model: savedField(parsed.model) ?? savedField(earlier.model) ?? defaults.model,
      voice: savedField(earlier.voice) ?? (isVoiceName(parsed.voice) ? parsed.voice : undefined) ?? defaults.voice,
    };
  } catch {
    return defaults;
  }
}

async function writeSettings(settings: StoredSettings, root: string): Promise<void> {
  await mkdir(root, { recursive: true });
  const file = settingsPath(root);
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

function settingsPath(root: string): string {
  return path.join(root, "speech-settings.json");
}

function speechHash(text: string, settings: StoredSettings): string {
  return createHash("sha256").update(`${recordingIdentity(settings)}\n${text}`).digest("hex");
}

function savedField(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : undefined;
}

// The same key once named the kind of voice. Those words are not voices.
function isVoiceName(value: unknown): value is string {
  return savedField(value) !== undefined && value !== "kokoro" && value !== "local" && value !== "server";
}

function plainField(value: unknown, label: string, limit: number): string {
  if (typeof value !== "string") throw new SpeechError(`Enter the ${label}.`, 400);
  const text = value.trim();
  if (!text) throw new SpeechError(`Enter the ${label}.`, 400);
  if (text.length > limit || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new SpeechError(`That ${label} is not usable.`, 400);
  }
  return text;
}

function audioExtension(type: string): "wav" | "mp3" | undefined {
  const mime = type.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (mime === "audio/wav" || mime === "audio/wave" || mime === "audio/x-wav") return "wav";
  if (mime === "audio/mpeg" || mime === "audio/mp3") return "mp3";
  return undefined;
}

function validDays(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= RETENTION_LIMIT;
}

function isUsableDirectory(value: string): boolean {
  if (value.includes("\0")) return false;
  const trimmed = value.trim();
  if (!path.isAbsolute(trimmed)) return false;
  const resolved = path.resolve(trimmed);
  return resolved !== path.parse(resolved).root;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
