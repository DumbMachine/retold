import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";

import { agentDirectory } from "./feeds.ts";
import { InstallTally, failureSentence, modelBytes, modelCached, modelSize, repoOf, setupSentence, type SetupStage } from "./voice-setup.ts";

// The voice is a speech process this program starts, watches, and
// stops. The page and the rest of the CLI never see its port. Today that
// process is MLX Audio, run through uv, so it needs a Mac with Apple silicon.

export type EngineState = "unavailable" | "off" | "starting" | "ready" | "failed";

export interface EngineStatus {
  readonly state: EngineState;
  /** One plain sentence: how far a start has got, or why it failed. */
  readonly detail: string | null;
  /** While starting: fetching what the process needs, fetching the model, or loading it. */
  readonly stage: SetupStage | null;
  /** Bytes of this stage's download that have arrived, and of all of it, when known. */
  readonly done: number | null;
  readonly total: number | null;
  /** How far this stage has got, 0 to 1, never going back; null when it cannot be told. */
  readonly fraction: number | null;
  /** Whether trying again could help (not on a Mac that cannot run the voice). */
  readonly retryable: boolean;
  /** The engine's last line of output, for whoever is fixing it. */
  readonly log: string | null;
}

/** Loads the chosen model by speaking a word to a running engine. speak.ts sets it, since it knows the voice. */
export interface Warmup {
  readonly model: () => Promise<string>;
  readonly speak: (base: string, signal: AbortSignal) => Promise<void>;
}

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineError";
  }
}

// Used when the program is not running from a checkout that has apps/voice and was given no project with a lock
// (the Mac app gives one). Without a lock uv takes the newest of everything, so what is known to break is capped:
// torch 2.16 took out torch.jit.script, which curated-transformers (under misaki's spaCy) calls on import, and
// every piece then ended with the connection cut ("terminated").
const PROJECT_FILE = `[project]
name = "hello-voice"
version = "0.0.0"
description = "The speech process hello starts for its voice."
requires-python = ">=3.12"
dependencies = [
  "mlx-audio[server]",
  "misaki[en]",
  "en-core-web-sm @ https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl",
  "torch<2.16",
]

[tool.uv]
package = false
`;

const START_LIMIT_MS = 20 * 60 * 1000;
const TAIL_LINES = 12;
const REVIVE_LIMIT = 3;
const REVIVE_WINDOW_MS = 10 * 60 * 1000;
const revived: number[] = [];

let child: ChildProcess | null = null;
let base: string | null = null;
let state: EngineState = "off";
let detail: string | null = null;
let starting: Promise<string> | null = null;
let stopping = false;
let stage: SetupStage | null = null;
let done: number | null = null;
let total: number | null = null;
let fraction: number | null = null;
let tally = new InstallTally();
let warmup: Warmup | null = null;
/** The model the running engine has spoken with, so a settings save that keeps it loads nothing. */
let loaded: string | null = null;

export function setWarmup(next: Warmup): void {
  warmup = next;
}

function setStage(next: SetupStage | null): void {
  if (next !== stage) fraction = null;
  stage = next;
  if (next !== "install") {
    done = null;
    total = null;
  }
  detail = setupSentence(stage, done, total);
}

function setBytes(arrived: number | null, of: number | null): void {
  done = arrived;
  total = of;
  if (arrived !== null && of) fraction = Math.max(fraction ?? 0, Math.min(1, arrived / of));
  detail = setupSentence(stage, done, total);
}
let tail: string[] = [];

// Tests speak to a stand-in instead of starting the real process.
let standIn: string | null = null;

export function useEngineAt(url: string | null): void {
  standIn = url;
}

export function engineSupported(): string | null {
  if (standIn) return null;
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    return "The voice needs a Mac with Apple silicon.";
  }
  return null;
}

export function engineStatus(): EngineStatus {
  const unsupported = engineSupported();
  if (unsupported) return { state: "unavailable", detail: unsupported, stage: null, done: null, total: null, fraction: null, retryable: false, log: null };
  const starting = state === "starting";
  return { state, detail, stage: starting ? stage : null, done: starting ? done : null, total: starting ? total : null, fraction: starting ? fraction : null, retryable: true, log: lastLine() };
}

// Resolves with the base URL once the speech process answers. A second caller
// joins the start already running. After a failure the next call tries again.
export function ensureEngine(): Promise<string> {
  if (standIn) return Promise.resolve(standIn);
  const unsupported = engineSupported();
  if (unsupported) return Promise.reject(new EngineError(unsupported));
  if (state === "ready" && base) return Promise.resolve(base);
  if (starting) return starting;
  const run = startEngine().finally(() => {
    if (starting === run) starting = null;
  });
  starting = run;
  return run;
}

export function stopEngine(): void {
  stopping = true;
  const current = child;
  child = null;
  base = null;
  state = "off";
  detail = null;
  stage = null;
  if (current) endProcess(current);
}

// The speech process keeps nothing that has to be saved, and one that is stuck
// ignores a polite signal. It runs in its own group, so this ends uv and the
// Python under it together.
function endProcess(target: ChildProcess): void {
  if (target.exitCode !== null || target.signalCode !== null || target.pid === undefined) return;
  try {
    process.kill(-target.pid, "SIGKILL");
  } catch {
    target.kill("SIGKILL");
  }
}

async function startEngine(): Promise<string> {
  stopping = false;
  state = "starting";
  tail = [];
  tally = new InstallTally();
  setStage("install");
  const home = path.join(agentDirectory(), "voice");
  try {
    await mkdir(home, { recursive: true });
    await stopStale(home);
    const project = await projectDirectory(home);
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    const started = spawn(
      "uv",
      ["run", ...(project.frozen ? ["--frozen"] : []), "--project", project.dir, "mlx_audio.server", "--host", "127.0.0.1", "--port", String(port), "--log-dir", path.join(home, "logs")],
      // A given project may sit where nothing can be written (inside the Mac app), so its environment lives here.
      { cwd: home, stdio: ["ignore", "pipe", "pipe"], env: project.frozen ? { ...process.env, UV_PROJECT_ENVIRONMENT: path.join(home, ".venv") } : process.env, detached: true },
    );
    child = started;
    let wasReady = false;
    let spawnError: Error | null = null;
    started.on("error", (error) => {
      spawnError = error;
    });
    started.stdout?.on("data", (chunk: Buffer) => note(started, chunk));
    started.stderr?.on("data", (chunk: Buffer) => note(started, chunk));
    started.on("exit", () => {
      void rm(pidFile(home), { force: true }).catch(() => undefined);
      if (child !== started) return;
      child = null;
      base = null;
      if (stopping) return;
      state = "failed";
      stage = null;
      detail = "The voice stopped.";
      // A voice that died while it was working is started again now, so the next play does not wait for the start.
      if (wasReady && revived.filter((at) => Date.now() - at < REVIVE_WINDOW_MS).length < REVIVE_LIMIT) {
        revived.push(Date.now());
        setTimeout(() => {
          if (!stopping && !child) void ensureEngine().catch(() => undefined);
        }, 1_000).unref();
      }
    });
    if (started.pid !== undefined) await writeFile(pidFile(home), `${started.pid}\n`).catch(() => undefined);

    const deadline = Date.now() + START_LIMIT_MS;
    for (;;) {
      if (spawnError) throw new EngineError(spawnFailure(spawnError));
      if (started.exitCode !== null || started.signalCode !== null) {
        throw new EngineError(failureSentence(tail));
      }
      if (child !== started) throw new EngineError("The voice was stopped.");
      if (await answers(url)) break;
      if (Date.now() > deadline) {
        endProcess(started);
        throw new EngineError("The voice took too long to start.");
      }
      await delay(300);
    }
    // Ready means it can speak: the model is fetched and loaded first, and the page shows how far that has got.
    await loadModel(`${url}/v1`, started, deadline);
    if (child !== started) throw new EngineError(started.exitCode !== null || started.signalCode !== null ? failureSentence(tail) : "The voice was stopped.");
    base = `${url}/v1`;
    wasReady = true;
    state = "ready";
    stage = null;
    detail = null;
    return base;
  } catch (error: unknown) {
    if (!stopping) {
      state = "failed";
      stage = null;
      detail = error instanceof Error && error.message ? error.message : "The voice did not start.";
    }
    throw error instanceof EngineError ? error : new EngineError(detail ?? "The voice did not start.");
  }
}

// Output comes in chunks that can end partway through a line, so the end of each chunk waits for the next.
const partial = new WeakMap<ChildProcess, string>();

function note(from: ChildProcess, chunk: Buffer): void {
  if (child !== from) return;
  const lines = ((partial.get(from) ?? "") + chunk.toString("utf8")).split(/[\r\n]+/);
  partial.set(from, lines.pop() ?? "");
  for (const raw of lines) {
    const line = raw.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim();
    if (!line) continue;
    // What a start did goes to the log, so a start that went wrong can be read afterwards.
    if (state === "starting") console.log(`[voice] ${line.slice(0, 200)}`);
    tail.push(line.slice(0, 200));
    if (tail.length > TAIL_LINES) tail.shift();
    // uv says what it is downloading the first time. Count it in megabytes instead of showing its lines.
    if (state === "starting" && stage === "install" && tally.read(line)) {
      const seen = tally.progress();
      setBytes(seen.done, seen.total > 0 ? seen.total : null);
      if (tally.installed) fraction = 1;
    }
  }
}

// Speaks one word to an engine that answers, so the model is downloaded and loaded before it is called ready.
// While it downloads, the model's folder is measured each second against the size Hugging Face lists for it.
// A word that fails does not fail the start: the engine answers, and playing says what the model did.
async function loadModel(at: string, owner: ChildProcess, deadline: number): Promise<void> {
  const chosen = warmup;
  if (!chosen) return;
  const model = await chosen.model().catch(() => "");
  const repo = repoOf(model);
  const fetching = repo !== null && !(await modelCached(repo));
  setStage(fetching ? "model" : "load");
  const stop = new AbortController();
  let size: number | null = null;
  let timer: NodeJS.Timeout | null = null;
  if (fetching && repo) {
    void modelSize(repo, AbortSignal.any([stop.signal, AbortSignal.timeout(15_000)])).then((found) => {
      size = found;
    });
    const measure = async () => {
      const arrived = await modelBytes(repo);
      if (stop.signal.aborted || stage !== "model") return;
      // Once every byte is here what is left is loading it, which takes most of a minute the first time.
      if (size !== null && arrived >= size) {
        setStage("load");
        return;
      }
      setBytes(arrived, size);
      timer = setTimeout(() => void measure(), 1_000);
    };
    void measure();
  }
  try {
    loaded = null;
    await chosen.speak(at, AbortSignal.any([stop.signal, AbortSignal.timeout(Math.max(60_000, deadline - Date.now()))]));
    loaded = model;
  } catch (error: unknown) {
    if (child === owner) console.error(`[voice] the first word failed: ${error instanceof Error ? error.message : String(error)}; the engine said: ${lastLine() ?? "nothing"}`);
  } finally {
    stop.abort();
    if (timer) clearTimeout(timer);
  }
}

/**
 * Loads the voice chosen in Settings. A running engine loads it now and says so; one that is not running starts.
 * Either way the next piece waits for it.
 */
export async function loadVoice(): Promise<string> {
  if (standIn) return standIn;
  const running = child;
  if (state !== "ready" || !base || !running) return ensureEngine();
  const wanted = await warmup?.model().catch(() => null);
  if (!wanted || wanted === loaded || state !== "ready" || !base) return ensureEngine();
  const at = base;
  state = "starting";
  const run = loadModel(at, running, Date.now() + START_LIMIT_MS)
    .then(() => {
      if (child !== running) throw new EngineError("The voice stopped.");
      state = "ready";
      stage = null;
      detail = null;
      return at;
    })
    .finally(() => {
      if (starting === run) starting = null;
    });
  starting = run;
  return run;
}

/** The engine's last line of output, for the log when a recording breaks off. */
export function engineLastLine(): string | null {
  return lastLine();
}

function lastLine(): string | null {
  return tail[tail.length - 1] ?? null;
}

function spawnFailure(error: Error): string {
  if ("code" in error && error.code === "ENOENT") {
    return "The voice needs uv, and it is not on the PATH. Install it from https://docs.astral.sh/uv/ and press play again.";
  }
  return `The voice did not start: ${error.message}`;
}

// HELLO_VOICE_PROJECT names a project with its lock (the Mac app carries apps/voice), run frozen so the versions are
// the ones tested. A checkout has apps/voice with its lock too. Anywhere else the project above is written under the
// agent directory, and written again when it is not this program's own, so a newer cap reaches an older install.
async function projectDirectory(home: string): Promise<{ readonly dir: string; readonly frozen: boolean }> {
  const chosen = (process.env.HELLO_VOICE_PROJECT ?? "").trim();
  if (chosen) {
    const dir = path.resolve(chosen);
    return { dir, frozen: existsSync(path.join(dir, "uv.lock")) };
  }
  const entry = process.argv[1];
  if (entry) {
    const checkout = path.resolve(path.dirname(path.resolve(entry)), "../../voice");
    if (existsSync(path.join(checkout, "pyproject.toml"))) return { dir: checkout, frozen: false };
  }
  const file = path.join(home, "pyproject.toml");
  const current = await readFile(file, "utf8").catch(() => null);
  if (current !== PROJECT_FILE) {
    await writeFile(file, PROJECT_FILE);
    // A lock made for the old project would keep what the new one caps.
    await rm(path.join(home, "uv.lock"), { force: true });
  }
  return { dir: home, frozen: false };
}

// A crash can leave the last speech process running. Stop it before starting another.
async function stopStale(home: string): Promise<void> {
  let pid: number;
  try {
    pid = Number((await readFile(pidFile(home), "utf8")).trim());
  } catch {
    return;
  }
  await rm(pidFile(home), { force: true }).catch(() => undefined);
  if (!Number.isInteger(pid) || pid <= 1) return;
  const command = await commandOf(pid);
  // Only the engine this folder started: its command names this folder's logs. A copied folder carries
  // another program's pid, and killing that one silenced a running app.
  if (!command.includes("mlx_audio.server") || !command.includes(path.join(home, "logs"))) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

function commandOf(pid: number): Promise<string> {
  return new Promise((resolve) => {
    const ps = spawn("ps", ["-p", String(pid), "-o", "command="], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    ps.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    ps.on("error", () => resolve(""));
    ps.on("close", () => resolve(out));
  });
}

function pidFile(home: string): string {
  return path.join(home, "engine.pid");
}

async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/`, { signal: AbortSignal.timeout(2_000) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = address !== null && typeof address !== "string" ? address.port : 0;
      probe.close(() => {
        if (port > 0) resolve(port);
        else reject(new EngineError("Could not find a free port for the voice."));
      });
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

process.on("exit", () => {
  if (child) endProcess(child);
});
