import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { DownloadError, downloadArtifact } from "./download.ts";

const servers: Array<{ close: () => Promise<void> }> = [];

after(async () => {
  await Promise.all(servers.map((server) => server.close()));
});

test("downloads a pinned file in ranged pieces", async () => {
  const bytes = Buffer.from("abcdefghijklmnopqrstuvwxyz");
  const server = await serve(bytes);
  const root = await mkdtemp(path.join(tmpdir(), "hello-download-"));
  const file = path.join(root, "nested", "voice.bin");
  const ranges: string[] = [];
  try {
    await downloadArtifact(
      { url: `${server.url}/voice.bin`, file, size: bytes.length, sha256: sha256(bytes) },
      {
        chunkBytes: 10,
        fetch: async (input, init) => {
          const range = header(init, "range");
          if (range) ranges.push(range);
          return fetch(input, init);
        },
      },
    );
    const saved = await readFile(file);
    if (!saved.equals(bytes)) throw new Error("saved bytes differ");
    if (ranges[0] !== "bytes=0-9") throw new Error(`first range was ${ranges[0]}`);
    if (!ranges.includes(`bytes=20-${bytes.length - 1}`)) throw new Error(`ranges were ${ranges.join(", ")}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("resumes from the partial file", async () => {
  const bytes = Buffer.from("0123456789abcdef");
  const server = await serve(bytes);
  const root = await mkdtemp(path.join(tmpdir(), "hello-download-"));
  const file = path.join(root, "model.bin");
  const ranges: string[] = [];
  try {
    await writeFile(`${file}.partial`, bytes.subarray(0, 6));
    await downloadArtifact(
      { url: `${server.url}/model.bin`, file, size: bytes.length, sha256: sha256(bytes) },
      {
        chunkBytes: 4,
        fetch: async (input, init) => {
          const range = header(init, "range");
          if (range) ranges.push(range);
          return fetch(input, init);
        },
      },
    );
    if (ranges[0] !== "bytes=6-9") throw new Error(`resumed at ${ranges[0]}`);
    const saved = await readFile(file);
    if (!saved.equals(bytes)) throw new Error("resumed bytes differ");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("discards a partial that does not match the pin", async () => {
  const server = await serve(Buffer.from("not-the-pinned-bytes"));
  const root = await mkdtemp(path.join(tmpdir(), "hello-download-"));
  const file = path.join(root, "model.bin");
  const pinned = Buffer.from("the-pinned-bytes!!!!");
  try {
    await writeFile(`${file}.partial`, Buffer.from("stale"));
    let caught: unknown;
    try {
      await downloadArtifact(
        { url: `${server.url}/model.bin`, file, size: pinned.length, sha256: sha256(pinned) },
        { attempts: 1 },
      );
    } catch (error: unknown) {
      caught = error;
    }
    if (!(caught instanceof DownloadError)) throw new Error("expected a download error");
    await readFile(`${file}.partial`).then(
      () => {
        throw new Error("partial file was kept after a bad checksum");
      },
      () => undefined,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("replaces a partial when the server ignores Range", async () => {
  const bytes = Buffer.from("full-file-body");
  const server = await serve(bytes, { ignoreRange: true });
  const root = await mkdtemp(path.join(tmpdir(), "hello-download-"));
  const file = path.join(root, "model.bin");
  try {
    await writeFile(`${file}.partial`, Buffer.from("OLD"));
    await downloadArtifact({ url: `${server.url}/model.bin`, file, size: bytes.length, sha256: sha256(bytes) });
    const saved = await readFile(file);
    if (!saved.equals(bytes)) throw new Error(`kept a bad prefix: ${saved.toString()}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("retries a stalled piece and keeps the bytes already stored", async () => {
  const bytes = Buffer.from("abcdefghij");
  let calls = 0;
  const server = await serve(bytes, {
    beforeBody: (response, start) => {
      calls += 1;
      if (calls === 1 && start === 0) {
        response.write(bytes.subarray(0, 3));
        return "stall";
      }
      return "continue";
    },
  });
  const root = await mkdtemp(path.join(tmpdir(), "hello-download-"));
  const file = path.join(root, "model.bin");
  try {
    await downloadArtifact(
      { url: `${server.url}/model.bin`, file, size: bytes.length, sha256: sha256(bytes) },
      { chunkBytes: 10, idleMs: 80, pieceMs: 1_000, attempts: 3 },
    );
    const saved = await readFile(file);
    if (!saved.equals(bytes)) throw new Error("stalled download did not finish");
    if (calls < 2) throw new Error("stall was not retried");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function header(init: RequestInit | undefined, name: string): string | undefined {
  const headers = new Headers(init?.headers);
  return headers.get(name) ?? undefined;
}

async function serve(
  bytes: Buffer,
  options: {
    readonly ignoreRange?: boolean;
    readonly beforeBody?: (response: ServerResponse, start: number) => "stall" | "continue";
  } = {},
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const headerValue = request.headers.range;
    const range = options.ignoreRange ? undefined : /^bytes=(\d+)-(\d+)$/.exec(headerValue ?? "");
    const start = range ? Number(range[1]) : 0;
    const end = range ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    if (start >= bytes.length) {
      response.writeHead(416, { "content-range": `bytes */${bytes.length}` });
      response.end();
      return;
    }
    const slice = bytes.subarray(start, end + 1);
    if (range) {
      response.writeHead(206, {
        "accept-ranges": "bytes",
        "content-length": slice.length,
        "content-range": `bytes ${start}-${end}/${bytes.length}`,
        "content-type": "application/octet-stream",
      });
    } else {
      response.writeHead(200, {
        "content-length": bytes.length,
        "content-type": "application/octet-stream",
      });
    }
    if (options.beforeBody?.(response, start) === "stall") return;
    response.end(range ? slice : bytes);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("test server did not bind");
  const record = {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
  servers.push(record);
  return record;
}
