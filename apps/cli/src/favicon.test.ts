import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { FaviconError, iconCandidates, loadFavicon, sniffImage } from "./favicon.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);

test("a page's largest icon is preferred, and svg icons are skipped", () => {
  const html = [
    '<link rel="icon" href="/small.png" sizes="32x32">',
    '<link rel="apple-touch-icon" href="/large.png" sizes="180x180">',
    '<link rel="icon" href="/mark.svg" type="image/svg+xml">',
  ].join("");
  const icons = iconCandidates(html, "https://example.com/news");
  if (icons[0] !== "https://example.com/large.png") throw new Error(`first icon was ${icons[0]}`);
  if (icons[1] !== "https://example.com/small.png") throw new Error(`second icon was ${icons[1]}`);
  if (icons.includes("https://example.com/mark.svg")) throw new Error("an svg icon was kept");
  if (icons.at(-1) !== "https://example.com/favicon.ico") throw new Error("favicon.ico was not the fallback");
  if (sniffImage(PNG) !== "image/png") throw new Error("a png signature was not recognized");
});

test("a publication icon is read from the page, cached, and refused for other hosts", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-favicon-"));
  const previous = process.env.HELLO_AGENT_DIR;
  process.env.HELLO_AGENT_DIR = root;
  let hits = 0;
  const server = createServer((request, response) => {
    hits += 1;
    if (request.url === "/apple.png") {
      send(response, 200, "image/png", PNG);
      return;
    }
    const html = '<link rel="apple-touch-icon" href="/apple.png" sizes="180x180">';
    send(response, 200, "text/html; charset=utf-8", Buffer.from(html));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("test server did not bind");
  const page = `http://127.0.0.1:${address.port}/`;
  try {
    const first = await loadFavicon(page, () => true);
    const second = await loadFavicon(page, () => true);
    if (!first || !second) throw new Error("the icon was missing");
    if (!first.bytes.equals(PNG) || first.type !== "image/png") throw new Error("the icon bytes were wrong");
    if (hits !== 2) throw new Error(`the icon was downloaded ${hits} times`);
    let status = 0;
    try {
      await loadFavicon("https://evil.example/", () => false);
    } catch (error: unknown) {
      if (error instanceof FaviconError) status = error.status;
    }
    if (status !== 403) throw new Error(`an outside host returned ${status}`);
  } finally {
    if (previous === undefined) delete process.env.HELLO_AGENT_DIR;
    else process.env.HELLO_AGENT_DIR = previous;
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await rm(root, { recursive: true, force: true });
  }
});

function send(response: ServerResponse, status: number, type: string, body: Buffer): void {
  response.writeHead(status, { "content-type": type, "content-length": body.length });
  response.end(body);
}
