import { mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { dropSpeech, findSpeech, pruneSpeech, saveSpeech, speechLibrary, SpeechError, updateSpeechSettings } from "./speech.ts";

const wav = new Uint8Array(64).fill(1);
const DAY = 24 * 60 * 60 * 1000;

test("defaults to leaving preparation off and deleting audio after 30 days", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  try {
    const library = await speechLibrary(root);
    if (library.auto) throw new Error("preparation was on by default");
    if (library.model !== "mlx-community/Kokoro-82M-bf16") throw new Error(`model was ${library.model}`);
    if (library.voice !== "af_heart") throw new Error(`voice was ${library.voice}`);
    if (library.retentionDays !== 30) throw new Error(`retention was ${library.retentionDays}`);
    if (library.directory !== path.join(root, "speech")) throw new Error(`directory was ${library.directory}`);
    if (library.count !== 0 || library.bytes !== 0) throw new Error("an empty library reported files");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stores a recording and finds the same title again", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  const directory = path.join(root, "audio");
  try {
    await updateSpeechSettings({ auto: true, retentionDays: 30, directory }, root);
    await saveSpeech("  Hello   there ", wav, "audio/wav", root);
    const found = await findSpeech("Hello there", root);
    if (!found) throw new Error("saved speech was missing");
    if (found.type !== "audio/wav") throw new Error(`type was ${found.type}`);
    if (!found.file.startsWith(directory)) throw new Error(`file was ${found.file}`);
    const library = await speechLibrary(root);
    if (library.count !== 1 || library.bytes !== wav.byteLength) {
      throw new Error(`library was ${library.count} files, ${library.bytes} bytes`);
    }
    if (!library.auto) throw new Error("auto was not saved");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("drops the recording for the current voice so it can be spoken again", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  const directory = path.join(root, "audio");
  try {
    await updateSpeechSettings({ auto: false, retentionDays: 30, directory }, root);
    await saveSpeech("Hello there", wav, "audio/wav", root);
    await dropSpeech("  Hello   there ", root);
    if (await findSpeech("Hello there", root)) throw new Error("dropped recording was still found");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("keeps the newest recording when the same title is saved again", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  const directory = path.join(root, "audio");
  try {
    await updateSpeechSettings({ auto: false, retentionDays: 30, directory }, root);
    await saveSpeech("Hello", wav, "audio/wav", root);
    const mp3 = new Uint8Array(80).fill(2);
    await saveSpeech("Hello", mp3, "audio/mpeg", root);
    const found = await findSpeech("Hello", root);
    if (!found || found.type !== "audio/mpeg") throw new Error("mp3 did not replace the wav");
    const wavStat = await stat(found.file.replace(/\.mp3$/, ".wav")).then(
      () => true,
      () => false,
    );
    if (wavStat) throw new Error("the previous wav was left behind");
    const library = await speechLibrary(root);
    if (library.count !== 1 || library.bytes !== mp3.byteLength) throw new Error("both copies were counted");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("deletes only recordings older than the retention window", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  const directory = path.join(root, "audio");
  const now = Date.parse("2026-11-04T00:00:00Z");
  try {
    await updateSpeechSettings({ auto: false, retentionDays: 30, directory }, root);
    await saveSpeech("Old title", wav, "audio/wav", root);
    await saveSpeech("Fresh title", wav, "audio/wave", root);
    const old = await findSpeech("Old title", root);
    const fresh = await findSpeech("Fresh title", root);
    if (!old || !fresh) throw new Error("expected both recordings");
    await utimes(old.file, new Date(now - 31 * DAY), new Date(now - 31 * DAY));
    await utimes(fresh.file, new Date(now - 10 * DAY), new Date(now - 10 * DAY));
    const note = path.join(directory, "notes.txt");
    await writeFile(note, "keep me");
    await utimes(note, new Date(now - 400 * DAY), new Date(now - 400 * DAY));
    const stray = path.join(directory, "not-a-speech.wav");
    await writeFile(stray, wav);
    await utimes(stray, new Date(now - 400 * DAY), new Date(now - 400 * DAY));

    const removed = await pruneSpeech(now, root);
    if (removed !== 1) throw new Error(`removed ${removed} files`);
    if (await findSpeech("Old title", root)) throw new Error("old recording was kept");
    if (!(await findSpeech("Fresh title", root))) throw new Error("fresh recording was removed");
    await stat(note);
    await stat(stray);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("keeps old recordings when retention is zero", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  const now = Date.parse("2026-11-04T00:00:00Z");
  try {
    await updateSpeechSettings({ auto: false, retentionDays: 0, directory: path.join(root, "audio") }, root);
    await saveSpeech("Old title", wav, "audio/wav", root);
    const found = await findSpeech("Old title", root);
    if (!found) throw new Error("missing recording");
    await utimes(found.file, new Date(now - 400 * DAY), new Date(now - 400 * DAY));
    const removed = await pruneSpeech(now, root);
    if (removed !== 0) throw new Error(`removed ${removed} files`);
    if (!(await findSpeech("Old title", root))) throw new Error("retention zero still deleted the file");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses a relative audio folder", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  try {
    let caught: unknown;
    try {
      await updateSpeechSettings({ auto: false, retentionDays: 30, directory: "speech" }, root);
    } catch (error: unknown) {
      caught = error;
    }
    if (!(caught instanceof SpeechError) || caught.status !== 400) throw new Error("relative folder was accepted");
    const library = await speechLibrary(root);
    if (library.directory !== path.join(root, "speech")) throw new Error("a rejected save changed the folder");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a recording stays with the model and voice that made it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  const directory = path.join(root, "audio");
  try {
    const chosen = { model: "mlx-community/Kokoro-82M-4bit", voice: "bf_emma" };
    await updateSpeechSettings({ auto: false, retentionDays: 30, directory, ...chosen }, root);
    const library = await speechLibrary(root);
    if (library.model !== chosen.model || library.voice !== chosen.voice) throw new Error("the model or voice was not saved");
    await saveSpeech("Hello", new Uint8Array(64), "audio/mpeg", root);
    if (!(await findSpeech("Hello", root))) throw new Error("the recording was missing");
    await updateSpeechSettings({ auto: false, retentionDays: 30, directory, ...chosen, voice: "af_heart" }, root);
    if (await findSpeech("Hello", root)) throw new Error("another voice reused the recording");
    await updateSpeechSettings({ auto: false, retentionDays: 30, directory, ...chosen }, root);
    if (!(await findSpeech("Hello", root))) throw new Error("the recording was lost");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("settings saved by an earlier version keep their model and voice", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  try {
    await writeFile(
      path.join(root, "speech-settings.json"),
      JSON.stringify({ auto: true, retentionDays: 30, directory: path.join(root, "audio"), kokoro: "7m", voice: "local", local: { model: "mlx-community/Kokoro-82M-8bit", voice: "am_adam" } }),
    );
    const library = await speechLibrary(root);
    if (library.model !== "mlx-community/Kokoro-82M-8bit" || library.voice !== "am_adam") throw new Error(`read ${library.model} ${library.voice}`);
    if (library.ahead !== "all") throw new Error("the old switch was lost");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recording ahead is off until it is chosen, and the old switch still means every article", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  const directory = path.join(root, "audio");
  try {
    if ((await speechLibrary(root)).ahead !== "off") throw new Error("recording ahead was on by default");
    await updateSpeechSettings({ ahead: "today", retentionDays: 30, directory }, root);
    const today = await speechLibrary(root);
    if (today.ahead !== "today" || today.auto) throw new Error(`ahead was ${today.ahead}`);
    await updateSpeechSettings({ auto: true, retentionDays: 30, directory }, root);
    if ((await speechLibrary(root)).ahead !== "all") throw new Error("the old switch did not mean every article");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the recording of a long story is kept, so it is made once", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speech-"));
  try {
    // Forty-three minutes came to 41.6 MB. A limit of 24 MB used to refuse it, and it was spoken again at every play.
    const text = "The river kept rising through the night. ".repeat(1_000);
    await saveSpeech(text, new Uint8Array(42_000_000).fill(1), "audio/mpeg", root);
    if (!(await findSpeech(text, root))) throw new Error("the recording was not kept");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
