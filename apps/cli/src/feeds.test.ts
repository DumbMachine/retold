import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { gapMs, MAX_STRETCH_MS } from "./feed-store.ts";
import { readFeed, refreshFeed } from "./feeds.ts";

const servers: Array<{ close: () => Promise<void> }> = [];
const previousAgent = process.env.HELLO_AGENT_DIR;

after(async () => {
  if (previousAgent === undefined) delete process.env.HELLO_AGENT_DIR;
  else process.env.HELLO_AGENT_DIR = previousAgent;
  await Promise.all(servers.map((server) => server.close()));
});

test("a cache hint cannot pull a feed sooner than the floor or later than five hours", () => {
  const hour = 60 * 60 * 1000;
  if (gapMs(hour, 30 * 60 * 1000) !== hour) throw new Error("a short hint beat the floor");
  if (gapMs(hour, 2 * hour) !== 2 * hour) throw new Error("a two hour hint was ignored");
  if (gapMs(hour, 24 * hour) !== MAX_STRETCH_MS) throw new Error("a day-long hint was not capped");
  if (gapMs(hour, null) !== hour) throw new Error("a missing hint dropped the floor");
});

test("opening a saved feed does not download it again", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-feeds-"));
  process.env.HELLO_AGENT_DIR = root;
  let hits = 0;
  const story = "The harbor stayed open through the storm. ".repeat(40);
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Harbor</title><ttl>120</ttl><item><title>Open harbor</title><description>${story}</description></item></channel></rss>`;
  const feed = await serve(() => {
    hits += 1;
    return { status: 200, body: rss, headers: { etag: '"harbor"', "cache-control": "max-age=7200", "content-type": "application/rss+xml" } satisfies Record<string, string> };
  });
  try {
    await writeCatalog(root, feed.url);
    const first = await readFeed("harbor");
    const second = await readFeed("harbor");
    if (hits !== 1) throw new Error(`the feed was downloaded ${hits} times`);
    if (first.items[0]?.title !== "Open harbor" || second.items[0]?.title !== "Open harbor") {
      throw new Error("the saved item was missing");
    }
    if (second.refreshing) throw new Error("a fresh feed started another check");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed refresh keeps the saved items", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-feeds-"));
  process.env.HELLO_AGENT_DIR = root;
  let fail = false;
  const story = "The harbor stayed open through the storm. ".repeat(40);
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Harbor</title><item><title>Open harbor</title><description>${story}</description></item></channel></rss>`;
  const feed = await serve((request): { status: number; body: string; headers: Record<string, string> } => {
    if (fail) return { status: 503, body: "busy", headers: { "retry-after": "120" } };
    const match = request.headers["if-none-match"];
    if (match === '"harbor"') return { status: 304, body: "", headers: { etag: '"harbor"' } satisfies Record<string, string> };
    return { status: 200, body: rss, headers: { etag: '"harbor"', "content-type": "application/rss+xml" } satisfies Record<string, string> };
  });
  try {
    await writeCatalog(root, feed.url);
    const first = await readFeed("harbor");
    if (first.items[0]?.title !== "Open harbor") throw new Error("the first read missed the item");
    fail = true;
    await refreshFeed("harbor", { force: true });
    const second = await readFeed("harbor");
    if (second.items[0]?.title !== "Open harbor") throw new Error("the failed refresh removed the item");
    if (!second.error?.includes("HTTP 503")) throw new Error(`error was ${second.error}`);
    fail = false;
    await refreshFeed("harbor", { force: true });
    const third = await readFeed("harbor");
    if (third.error) throw new Error(`a 304 left an error: ${third.error}`);
    if (third.items[0]?.title !== "Open harbor") throw new Error("the 304 dropped the item");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function writeCatalog(root: string, url: string): Promise<void> {
  return writeFile(
    path.join(root, "feeds.json"),
    `${JSON.stringify({ feeds: [{ id: "harbor", name: "Harbor", description: "The port", url }] }, null, 2)}\n`,
  );
}

function serve(
  handler: (request: IncomingMessage) => { status: number; body: string; headers: Record<string, string> },
): Promise<{ readonly url: string }> {
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const result = handler(request);
    response.writeHead(result.status, result.headers);
    response.end(result.body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("test server did not bind"));
        return;
      }
      const running = {
        url: `http://127.0.0.1:${address.port}/`,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      };
      servers.push(running);
      resolve(running);
    });
  });
}
