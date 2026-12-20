import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

// How far the voice has got the first time it starts: uv fetching what the speech process needs, then MLX Audio
// fetching the model, then loading it. Each says how much in megabytes, so a first start is never a bare spinner.

export type SetupStage = "install" | "model" | "load";

/** What uv has said it is downloading, read from its own lines ("Downloading torch (132.1MiB)", "Downloaded torch"). */
export class InstallTally {
  private readonly sizes = new Map<string, number>();
  private readonly finished = new Set<string>();
  installed = false;

  /** Reads one line of uv's output. True when it changed what is known. */
  read(line: string): boolean {
    const started = /^Downloading (\S+)(?: \([^)]*\))* \(([\d.]+)\s?(B|KiB|MiB|GiB)\)$/.exec(line);
    if (started) {
      this.sizes.set(started[1]!, bytesOf(Number(started[2]), started[3]!));
      return true;
    }
    const done = /^Downloaded (\S+)$/.exec(line);
    if (done) {
      this.finished.add(done[1]!);
      return true;
    }
    if (/^(Installed|Audited) \d+ packages?/.test(line)) {
      this.installed = true;
      return true;
    }
    return false;
  }

  /** Bytes of what was announced and what of it has arrived. uv announces only what is large enough to show. */
  progress(): { readonly done: number; readonly total: number } {
    let total = 0;
    let done = 0;
    for (const [name, size] of this.sizes) {
      total += size;
      if (this.finished.has(name)) done += size;
    }
    return { done, total };
  }
}

function bytesOf(value: number, unit: string): number {
  const scale = unit === "GiB" ? 1024 ** 3 : unit === "MiB" ? 1024 ** 2 : unit === "KiB" ? 1024 : 1;
  return Math.round(value * scale);
}

/** A size as people say it: "212 MB", "1.4 GB", "800 KB". */
export function megabytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes <= 0) return "0 MB";
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/** The one sentence for where the start has got. */
export function setupSentence(stage: SetupStage | null, done: number | null, total: number | null): string {
  if (stage === "install") {
    if (total && total > 0 && done !== null && done > 0) return `Downloading what the voice needs: ${megabytes(Math.min(done, total))} of ${megabytes(total)}.`;
    if (total && total > 0) return `Downloading what the voice needs (${megabytes(total)}).`;
    return "Setting up the voice. The first start takes a few minutes.";
  }
  if (stage === "model") {
    if (total && total > 0 && done !== null && done > 0) return `Downloading the voice: ${megabytes(Math.min(done, total))} of ${megabytes(total)}.`;
    if (total && total > 0) return `Downloading the voice (${megabytes(total)}).`;
    return "Downloading the voice.";
  }
  if (stage === "load") return "Loading the voice.";
  return "Starting the voice.";
}

/** Why a start failed, as one sentence a reader can act on. The lines themselves go to the log. */
export function failureSentence(lines: readonly string[]): string {
  const text = lines.join("\n");
  if (/failed to fetch|failed to download|could not connect|dns error|error sending request|connection (refused|reset|closed)|timed out|network is unreachable|no route to host|temporary failure in name resolution|LocalEntryNotFoundError|offline/i.test(text)) {
    return "The voice could not download what it needs. Check the internet connection and try again.";
  }
  if (/no space left on device/i.test(text)) return "The voice could not be set up: this Mac is out of disk space.";
  return "The voice did not start.";
}

/** Where Hugging Face keeps models, by its own rules. */
export function hubCache(env: NodeJS.ProcessEnv = process.env): string {
  if (env.HF_HUB_CACHE) return env.HF_HUB_CACHE;
  if (env.HUGGINGFACE_HUB_CACHE) return env.HUGGINGFACE_HUB_CACHE;
  if (env.HF_HOME) return path.join(env.HF_HOME, "hub");
  return path.join(env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "huggingface", "hub");
}

/** A Hugging Face repository name such as mlx-community/Kokoro-82M-bf16, or null for a folder on this Mac. */
export function repoOf(model: string): string | null {
  const name = model.trim();
  if (!name || name.startsWith("/") || name.startsWith("~") || name.startsWith(".")) return null;
  return /^[\w.-]+\/[\w.-]+$/.test(name) ? name : null;
}

function modelFolder(repo: string, env?: NodeJS.ProcessEnv): string {
  return path.join(hubCache(env), `models--${repo.replace("/", "--")}`);
}

/** Whether a model's weights are already here, so starting needs no download. */
export async function modelCached(repo: string, env?: NodeJS.ProcessEnv): Promise<boolean> {
  const snapshots = path.join(modelFolder(repo, env), "snapshots");
  const revisions = await readdir(snapshots).catch(() => [] as string[]);
  for (const revision of revisions) {
    const files = await readdir(path.join(snapshots, revision)).catch(() => [] as string[]);
    if (files.some((file) => file.endsWith(".safetensors"))) return true;
  }
  return false;
}

/** Bytes of the model on disk so far, files still arriving included. */
export async function modelBytes(repo: string, env?: NodeJS.ProcessEnv): Promise<number> {
  const blobs = path.join(modelFolder(repo, env), "blobs");
  const names = await readdir(blobs).catch(() => [] as string[]);
  let total = 0;
  for (const name of names) {
    // stat follows a link, so a blob kept elsewhere is counted at its size.
    const info = await stat(path.join(blobs, name)).catch(() => null);
    if (info?.isFile()) total += info.size;
  }
  return total;
}

// What MLX Audio downloads of a repository (DEFAULT_ALLOW_PATTERNS in mlx_audio/utils.py).
const FETCHED = /\.(json|safetensors|py|model|tiktoken|txt|jinja|jsonl|yaml|npz|pth)$/;

/** The size of what will be downloaded of a model, from Hugging Face's listing, or null when it cannot be had. */
export async function modelSize(repo: string, signal: AbortSignal, env: NodeJS.ProcessEnv = process.env): Promise<number | null> {
  const endpoint = (env.HF_ENDPOINT || "https://huggingface.co").replace(/\/+$/, "");
  try {
    const response = await fetch(`${endpoint}/api/models/${repo}/tree/main?recursive=true`, { signal });
    if (!response.ok) return null;
    return sizeOfListing((await response.json()) as unknown);
  } catch {
    return null;
  }
}

export function sizeOfListing(listing: unknown): number | null {
  if (!Array.isArray(listing)) return null;
  let total = 0;
  for (const entry of listing as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as { type?: unknown; path?: unknown; size?: unknown; lfs?: { size?: unknown } };
    if (item.type !== "file" || typeof item.path !== "string" || !FETCHED.test(item.path)) continue;
    const size = typeof item.lfs?.size === "number" ? item.lfs.size : typeof item.size === "number" ? item.size : 0;
    total += size;
  }
  return total > 0 ? total : null;
}
