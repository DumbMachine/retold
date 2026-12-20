import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

import { EngineError, engineLastLine, ensureEngine, loadVoice, setWarmup, stopEngine } from "./engine.ts";
import { agentDirectory } from "./feeds.ts";
import { findSpeech, resolveVoice, saveSpeech } from "./speech.ts";
import { TtsError, recordingIdentity, speakAt, speakPiece, speechText, voiceFor, type Voice } from "./tts.ts";

// An article is spoken in pieces. The first piece is a sentence or two, so
// sound starts after those instead of after the whole article. Each piece
// goes to every listener as soon as it exists. The joined recording is saved
// when the last piece is done, and later plays use that file.

type Send = (bytes: Buffer) => void;
type End = (error: Error | null) => void;

interface Listener {
  readonly send: Send;
  readonly end: End;
}

interface Job {
  readonly key: string;
  readonly spoken: string;
  readonly route: Voice;
  /** The voice it is read in: the one in Settings, or the one for the text's own language. */
  speakAs: Voice;
  readonly root: string;
  readonly pieces: Buffer[];
  readonly listeners: Set<Listener>;
  readonly stop: AbortController;
  // When someone last asked to hear this now. Zero means only background interest.
  wantedAt: number;
  done: boolean;
  error: Error | null;
  leave: ReturnType<typeof setTimeout> | null;
}

export type OpenedSpeech =
  | { readonly kind: "file"; readonly file: string; readonly type: string }
  | { readonly kind: "live"; readonly job: LiveSpeech };

export interface LiveSpeech {
  readonly attach: (request: IncomingMessage, response: ServerResponse) => void;
  // Listens with nothing attached, so the recording is made and saved anyway.
  readonly finished: () => Promise<void>;
}

export interface SpeechState {
  readonly state: "saved" | "speaking" | "none";
  readonly error: string | null;
  // Where the saved recording plays from.
  readonly file: string | null;
}

const LEAVE_MS = 3_000;
// A piece is two hundred characters at most and takes a few seconds. One that takes this long means the engine is stuck.
const PIECE_LIMIT_MS = 30_000;
const FIRST_PIECE_LIMIT_MS = 120_000;
const FAILURE_MS = 60_000;

const jobs = new Map<string, Job>();
const failures = new Map<string, { readonly message: string; readonly at: number }>();

// The saved file when there is one. Otherwise the recording being made, which
// starts now if nobody had asked for it yet.
// The engine speaks one word before it says it is ready, so the model is downloaded and loaded before the first play.
setWarmup({
  model: async () => (await resolveVoice()).model,
  speak: async (base, signal) => {
    const response = await speakAt(base, "Ready.", signal, await resolveVoice());
    await response.arrayBuffer();
  },
});

/** Loads the chosen model (starting the engine if it is not running), so the first play does not wait for it. */
export function warmVoice(_voice?: Voice): void {
  void loadVoice().catch(() => undefined);
}

export async function openSpeech(text: string, urgent: boolean, root = agentDirectory()): Promise<OpenedSpeech> {
  const spoken = speechText(text);
  const route = await resolveVoice(root);
  const key = jobKey(route, spoken);
  // A recording that was stopped is still here until its turn comes. Joining it would only be told "Stopped", so a new one is made.
  const running = jobs.get(key);
  if (running && !running.stop.signal.aborted) return { kind: "live", job: live(running, urgent) };
  const found = await findSpeech(spoken, root);
  if (found) return { kind: "file", file: found.file, type: found.type };
  const again = jobs.get(key);
  if (again && !again.stop.signal.aborted) return { kind: "live", job: live(again, urgent) };
  const job: Job = {
    key,
    spoken,
    route,
    speakAs: voiceFor(route, spoken),
    root,
    pieces: [],
    listeners: new Set(),
    stop: new AbortController(),
    wantedAt: 0,
    done: false,
    error: null,
    leave: null,
  };
  jobs.set(key, job);
  failures.delete(key);
  const opened = live(job, urgent);
  void run(job);
  return { kind: "live", job: opened };
}

export async function speechState(text: string, root = agentDirectory()): Promise<SpeechState> {
  const spoken = speechText(text);
  const key = jobKey(await resolveVoice(root), spoken);
  if (jobs.has(key)) return { state: "speaking", error: null, file: null };
  const found = await findSpeech(spoken, root);
  if (found) return { state: "saved", error: null, file: `/api/speech/file/${path.basename(found.file)}` };
  const failed = failures.get(key);
  if (failed && Date.now() - failed.at < FAILURE_MS) return { state: "none", error: failed.message, file: null };
  return { state: "none", error: null, file: null };
}

// The engine takes about a hundredth of a second per character, and it does
// not stop a piece it has started when the listener leaves. So pieces are
// short, and the first ones shortest: sound starts in under a second, each
// piece is still playing when the next is ready, and skipping to another
// article waits about two seconds at most for the piece in flight. An opening
// sentence is often longer than the first piece may be, so it is divided at a
// comma or, failing that, between words.
const PIECE_LIMITS = [80, 140, 200] as const;
const PIECE = 200;

export function speechChunks(text: string): string[] {
  const sentences = text.split(/(?<=[.!?]["')\]]?)\s+/).map((sentence) => sentence.trim());
  const chunks: string[] = [];
  let current = "";
  const limitNow = () => PIECE_LIMITS[chunks.length] ?? PIECE;
  for (const sentence of sentences) {
    let rest = sentence;
    while (rest) {
      const limit = limitNow();
      if (current && current.length + 1 + rest.length <= limit) {
        current = `${current} ${rest}`;
        break;
      }
      if (current) {
        chunks.push(current);
        current = "";
        continue;
      }
      if (rest.length <= limit) {
        current = rest;
        break;
      }
      const at = breakPoint(rest, limit);
      chunks.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

// Where to divide a sentence that is longer than a piece: after the last comma
// or similar mark that leaves a reasonable piece, otherwise at the last space.
function breakPoint(sentence: string, limit: number): number {
  const head = sentence.slice(0, limit);
  const floor = Math.floor(limit * 0.4);
  let clause = -1;
  for (const mark of [", ", "; ", ": ", " — ", " – ", " - "]) {
    const found = head.lastIndexOf(mark);
    if (found >= floor) clause = Math.max(clause, found + mark.trimEnd().length);
  }
  if (clause > 0) return clause;
  const space = head.lastIndexOf(" ");
  return space >= floor ? space : limit;
}

// Each piece arrives as its own mp3 file. The tags at its start and end are
// removed so the pieces join into one stream of audio frames.
export function audioFrames(bytes: Buffer): Buffer {
  let start = 0;
  let end = bytes.length;
  if (bytes.length > 10 && bytes.toString("latin1", 0, 3) === "ID3") {
    const size =
      (((bytes[6] ?? 0) & 0x7f) << 21) | (((bytes[7] ?? 0) & 0x7f) << 14) | (((bytes[8] ?? 0) & 0x7f) << 7) | ((bytes[9] ?? 0) & 0x7f);
    start = 10 + size + (((bytes[5] ?? 0) & 0x10) !== 0 ? 10 : 0);
  }
  if (end - start > 128 && bytes.toString("latin1", end - 128, end - 125) === "TAG") end -= 128;
  return start < end ? bytes.subarray(start, end) : bytes;
}

function live(job: Job, urgent: boolean): LiveSpeech {
  if (urgent) {
    job.wantedAt = Date.now();
    // Someone pressed play on this. Recordings nobody is listening to any more stop now instead of after the wait.
    for (const other of jobs.values()) {
      if (other !== job && other.listeners.size === 0 && other.leave) other.stop.abort();
    }
  }
  return {
    attach: (request, response) => {
      attach(job, request, response);
    },
    finished: () =>
      new Promise<void>((resolve, reject) => {
        if (job.done) {
          resolve();
          return;
        }
        if (job.error) {
          reject(job.error);
          return;
        }
        if (job.leave) {
          clearTimeout(job.leave);
          job.leave = null;
        }
        job.listeners.add({
          send: () => undefined,
          end: (error) => {
            if (error) reject(error);
            else resolve();
          },
        });
      }),
  };
}

function attach(job: Job, request: IncomingMessage, response: ServerResponse): void {
  let opened = false;
  const open = () => {
    if (opened) return;
    opened = true;
    response.writeHead(200, { "cache-control": "no-store", "content-type": "audio/mpeg" });
  };
  const listener: Listener = {
    send: (bytes) => {
      if (response.writableEnded || response.destroyed) return;
      open();
      response.write(bytes);
    },
    end: (error) => {
      job.listeners.delete(listener);
      if (response.writableEnded || response.destroyed) return;
      if (!error) {
        open();
        response.end();
        return;
      }
      if (opened) {
        response.destroy();
        return;
      }
      const status = error instanceof TtsError ? error.status : 502;
      response.writeHead(status, { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: error.message }));
    },
  };
  request.socket.setTimeout(0);
  for (const piece of job.pieces) listener.send(piece);
  if (job.done || job.error) {
    listener.end(job.error);
    return;
  }
  if (job.leave) {
    clearTimeout(job.leave);
    job.leave = null;
  }
  job.listeners.add(listener);
  // The response closes when the listener goes away. The request's own close
  // comes as soon as its body has been read, which for a posted article is at once.
  response.on("close", () => {
    if (!job.listeners.delete(listener)) return;
    if (job.listeners.size > 0 || job.done || job.error) return;
    // A player often reconnects a moment after it disconnects. Wait before giving up.
    job.leave = setTimeout(() => {
      if (job.listeners.size === 0) job.stop.abort();
    }, LEAVE_MS);
  });
}

async function run(job: Job): Promise<void> {
  try {
    for (const chunk of speechChunks(job.spoken)) {
      await turn(job);
      let frames: Buffer;
      try {
        if (job.stop.signal.aborted) throw new TtsError("Stopped.", 499);
        // A stuck engine is restarted and the piece asked for once more, so whoever is waiting hears it a little late instead of being told to press play again.
        let response: Response | undefined;
        for (let attempt = 0; !response; attempt += 1) {
          // The limit is on the piece, not on starting the engine. Counting the start once killed an engine that was about to answer, again and again.
          const engine = await engineUp();
          if (job.stop.signal.aborted) throw new TtsError("Stopped.", 499);
          // The first piece after a start also loads the model, so it gets longer.
          const limit = AbortSignal.timeout(engine === spokenWith ? PIECE_LIMIT_MS : FIRST_PIECE_LIMIT_MS);
          try {
            response = await speakPiece(chunk, AbortSignal.any([job.stop.signal, limit]), job.speakAs);
            spokenWith = engine;
          } catch (error: unknown) {
            // A voice for another language may not be installed. The text is read in the voice from Settings instead.
            if (!limit.aborted && !job.stop.signal.aborted && job.speakAs !== job.route) {
              job.speakAs = job.route;
              continue;
            }
            if (!limit.aborted || job.stop.signal.aborted) throw error;
            stopEngine();
            if (attempt > 0) throw new TtsError("The voice stopped answering and was restarted. Press play again.", 504);
          }
        }
        const type = (response.headers.get("content-type") ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
        if (type !== "audio/mpeg" && type !== "audio/mp3") {
          await response.body?.cancel();
          throw new TtsError("The voice did not answer with mp3 audio.", 502);
        }
        frames = audioFrames(Buffer.from(await response.arrayBuffer()));
      } finally {
        release();
      }
      job.pieces.push(frames);
      for (const listener of [...job.listeners]) listener.send(frames);
    }
    const route = await resolveVoice(job.root);
    // Settings may have changed while this was spoken. The file belongs to the voice that made it.
    if (recordingIdentity(route) === recordingIdentity(job.route)) {
      // What was heard was heard. But a recording that is not kept is made again at every play, so the log says why.
      await saveSpeech(job.spoken, Buffer.concat(job.pieces), "audio/mpeg", job.root).catch((error: unknown) => {
        console.error(`[voice] could not save a recording: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    job.done = true;
    for (const listener of [...job.listeners]) listener.end(null);
  } catch (error: unknown) {
    // A cut connection reaches here as a bare "terminated" or "fetch failed". The page says one plain sentence;
    // the log keeps what the engine said last, which is where the reason is.
    const failure =
      error instanceof TtsError
        ? error
        : new TtsError("The voice stopped partway through. Press play to try again.", 502);
    if (!(error instanceof TtsError) && !job.stop.signal.aborted) {
      console.error(`[voice] ${error instanceof Error ? error.message : String(error)}; the engine said: ${engineLastLine() ?? "nothing"}`);
    }
    job.error = failure;
    if (!job.stop.signal.aborted) failures.set(job.key, { message: failure.message, at: Date.now() });
    for (const listener of [...job.listeners]) listener.end(failure);
  } finally {
    if (job.leave) clearTimeout(job.leave);
    if (jobs.get(job.key) === job) jobs.delete(job.key);
  }
}

/** The engine that has already spoken a piece, so its model is loaded. */
let spokenWith: string | null = null;

async function engineUp(): Promise<string> {
  try {
    return await ensureEngine();
  } catch (error: unknown) {
    throw new TtsError(error instanceof EngineError ? error.message : "The voice did not start.", 503);
  }
}

// One piece is spoken at a time. Whatever someone asked to hear most recently goes next.
let busy = false;
const waiting: { readonly job: Job; readonly go: () => void }[] = [];

function turn(job: Job): Promise<void> {
  if (!busy) {
    busy = true;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiting.push({ job, go: resolve });
  });
}

function release(): void {
  let best = -1;
  for (let index = 0; index < waiting.length; index += 1) {
    const candidate = waiting[index];
    const current = waiting[best];
    if (!candidate) continue;
    if (!current || candidate.job.wantedAt > current.job.wantedAt) best = index;
  }
  const next = best >= 0 ? waiting.splice(best, 1)[0] : undefined;
  if (!next) {
    busy = false;
    return;
  }
  next.go();
}

function jobKey(route: Voice, spoken: string): string {
  return `${recordingIdentity(route)}\n${spoken}`;
}
