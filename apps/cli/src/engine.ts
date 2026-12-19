import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";

import { agentDirectory } from "./feeds.ts";

// The voice is a speech process this program starts, watches, and
// stops. The page and the rest of the CLI never see its port. Today that
// process is MLX Audio, run through uv, so it needs a Mac with Apple silicon.

export type EngineState = "unavailable" | "off" | "starting" | "ready" | "failed";

export interface EngineStatus {
  readonly state: EngineState;
  readonly detail: string | null;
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
  if (unsupported) return { state: "unavailable", detail: unsupported };
  return { state, detail };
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
  detail = "Starting the voice. The first start can take a few minutes.";
  tail = [];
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
      detail = `The voice stopped. ${lastLine() ?? "It gave no reason."}`;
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
        throw new EngineError(`The voice did not start. ${lastLine() ?? "It gave no reason."}`);
      }
      if (child !== started) throw new EngineError("The voice was stopped.");
      if (await answers(url)) break;
      if (Date.now() > deadline) {
        endProcess(started);
        throw new EngineError("The voice took too long to start.");
      }
      await delay(300);
    }
    base = `${url}/v1`;
    wasReady = true;
    state = "ready";
    detail = null;
    return base;
  } catch (error: unknown) {
    if (!stopping) {
      state = "failed";
      detail = error instanceof Error && error.message ? error.message : "The voice did not start.";
    }
    throw error instanceof EngineError ? error : new EngineError(detail ?? "The voice did not start.");
  }
}

function note(from: ChildProcess, chunk: Buffer): void {
  if (child !== from) return;
  for (const raw of chunk.toString("utf8").split(/[\r\n]+/)) {
    const line = raw.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim();
    if (!line) continue;
    tail.push(line.slice(0, 200));
    if (tail.length > TAIL_LINES) tail.shift();
    // uv prints what it is installing the first time. Show that instead of a bare spinner.
    if (state === "starting") detail = `Starting the voice. ${line.slice(0, 120)}`;
  }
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
