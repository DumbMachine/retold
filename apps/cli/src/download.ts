import { createHash } from "node:crypto";
import { open, mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";

// Node reads this the first time fetch runs. It sends model downloads through
// HTTPS_PROXY / HTTP_PROXY / NO_PROXY, the same way a browser would.
if (process.env.NODE_USE_ENV_PROXY === undefined) {
  process.env.NODE_USE_ENV_PROXY = "1";
}

const CHUNK_BYTES = 8 * 1024 * 1024;
const ATTEMPTS = 5;
const IDLE_MS = 60_000;
const PIECE_MS = 5 * 60_000;

export class DownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DownloadError";
  }
}

export interface Artifact {
  readonly url: string;
  readonly file: string;
  readonly size: number;
  readonly sha256: string;
}

export interface DownloadOptions {
  readonly fetch?: typeof fetch;
  readonly onProgress?: (received: number) => void;
  readonly chunkBytes?: number;
  readonly attempts?: number;
  readonly idleMs?: number;
  readonly pieceMs?: number;
}

// A finished file replaces its `.partial` only after the size and SHA-256 match
// the pin. A failed attempt leaves the partial in place so the next call continues
// with a Range request. A checksum mismatch deletes that partial: those bytes
// cannot be trusted as a prefix.
export async function downloadArtifact(artifact: Artifact, options: DownloadOptions = {}): Promise<void> {
  if (!Number.isSafeInteger(artifact.size) || artifact.size < 0) {
    throw new DownloadError(`The pinned size for ${path.basename(artifact.file)} is not usable.`);
  }
  await mkdir(path.dirname(artifact.file), { recursive: true });
  if (await fileMatches(artifact.file, artifact.size, artifact.sha256)) return;

  const partial = `${artifact.file}.partial`;
  let received = await fileSize(partial);
  if (received > artifact.size) {
    await rm(partial, { force: true });
    received = 0;
  }

  const fetchImpl = options.fetch ?? fetch;
  const chunkBytes = options.chunkBytes ?? CHUNK_BYTES;
  const attempts = options.attempts ?? ATTEMPTS;
  const idleMs = options.idleMs ?? IDLE_MS;
  const pieceMs = options.pieceMs ?? PIECE_MS;
  let attempt = 0;

  while (received < artifact.size) {
    const before = received;
    try {
      received = await pullPiece(artifact, partial, received, fetchImpl, chunkBytes, idleMs, pieceMs, options.onProgress);
      if (received <= before) {
        throw new DownloadError(
          `Couldn't reach ${hostOf(artifact.url)}: the transfer ended early. The partial download is saved. Play again to resume.`,
        );
      }
      attempt = 0;
      options.onProgress?.(received);
    } catch (error: unknown) {
      attempt += 1;
      received = await fileSize(partial);
      options.onProgress?.(Math.min(received, artifact.size));
      if (attempt >= attempts) throw explain(error, artifact.url);
      await delay(Math.min(8_000, 500 * 2 ** (attempt - 1)));
    }
  }

  if (!(await fileMatches(partial, artifact.size, artifact.sha256))) {
    await rm(partial, { force: true });
    throw new DownloadError(
      `The download from ${hostOf(artifact.url)} didn't match the pinned ${path.basename(artifact.file)}. That partial file was discarded. Play again to retry.`,
    );
  }
  await rename(partial, artifact.file);
}

async function pullPiece(
  artifact: Artifact,
  partial: string,
  received: number,
  fetchImpl: typeof fetch,
  chunkBytes: number,
  idleMs: number,
  pieceMs: number,
  onProgress?: (received: number) => void,
): Promise<number> {
  const end = Math.min(received + chunkBytes, artifact.size) - 1;
  const controller = new AbortController();
  const pieceTimer = setTimeout(() => controller.abort(), pieceMs);
  let idleTimer = setTimeout(() => controller.abort(), idleMs);
  const bumpIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), idleMs);
  };

  try {
    const response = await fetchImpl(artifact.url, {
      headers: {
        Range: `bytes=${received}-${end}`,
        "User-Agent": "hello-tts",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    if (response.status === 416) {
      if (received === artifact.size) return received;
      throw new DownloadError(
        `Couldn't resume ${path.basename(artifact.file)} from ${hostOf(artifact.url)}: the server refused byte ${received}. The partial download is saved. Play again to resume.`,
      );
    }
    if (response.status !== 200 && response.status !== 206) {
      throw new DownloadError(
        `Couldn't reach ${hostOf(artifact.url)}: HTTP ${response.status}. The partial download is saved. Play again to resume.`,
      );
    }

    const replace = response.status === 200;
    if (replace && received > 0) {
      // The server ignored Range and sent the whole file. Keep none of the old prefix.
      await rm(partial, { force: true });
    }
    if (!replace) {
      const start = contentRangeStart(response.headers.get("content-range"), artifact.size);
      if (start !== received) {
        throw new DownloadError(
          `Couldn't resume ${path.basename(artifact.file)} from ${hostOf(artifact.url)}: the server answered at byte ${start}. The partial download is saved. Play again to resume.`,
        );
      }
    }

    const body = response.body;
    if (!body) {
      throw new DownloadError(
        `Couldn't reach ${hostOf(artifact.url)}: the response had no body. The partial download is saved. Play again to resume.`,
      );
    }

    const handle = await open(partial, replace ? "w" : "a");
    let written = replace ? 0 : received;
    let reported = written;
    try {
      const reader = body.getReader();
      while (written < artifact.size) {
        const next = await reader.read();
        if (next.done) break;
        bumpIdle();
        const room = artifact.size - written;
        const bytes = next.value.byteLength > room ? next.value.subarray(0, room) : next.value;
        await handle.write(bytes);
        written += bytes.byteLength;
        if (written - reported >= 256 * 1024) {
          onProgress?.(written);
          reported = written;
        }
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    onProgress?.(written);
    return written;
  } finally {
    clearTimeout(pieceTimer);
    clearTimeout(idleTimer);
  }
}

function contentRangeStart(header: string | null, expectedSize: number): number {
  const match = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(header ?? "");
  if (!match) {
    throw new DownloadError("The server agreed to resume but didn't say which bytes it sent.");
  }
  const total = match[2] === "*" ? expectedSize : Number(match[2]);
  if (total !== expectedSize) {
    throw new DownloadError(`The server says this file is ${total} bytes. The pin says ${expectedSize}.`);
  }
  return Number(match[1]);
}

async function fileMatches(file: string, size: number, sha256: string): Promise<boolean> {
  if ((await fileSize(file)) !== size) return false;
  return (await hashFile(file)) === sha256;
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  const handle = await open(file, "r");
  try {
    for await (const chunk of handle.createReadStream()) {
      hash.update(chunk);
    }
  } finally {
    await handle.close();
  }
  return hash.digest("hex");
}

async function fileSize(file: string): Promise<number> {
  try {
    const info = await stat(file);
    return info.isFile() ? info.size : 0;
  } catch (error: unknown) {
    if (isNotFound(error)) return 0;
    throw error;
  }
}

function explain(error: unknown, url: string): DownloadError {
  if (error instanceof DownloadError) return error;
  const host = hostOf(url);
  if (error instanceof Error && error.name === "AbortError") {
    return new DownloadError(
      `Couldn't reach ${host}: the transfer stalled. The partial download is saved. Play again to resume.`,
    );
  }
  const detail = error instanceof Error && error.message ? error.message : "the connection failed";
  return new DownloadError(`Couldn't reach ${host}: ${detail}. The partial download is saved. Play again to resume.`);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "the model host";
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
