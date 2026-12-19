import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { extractArticle, resolveItemText } from "./article.ts";
import { readFeed } from "./feeds.ts";
import { speechText } from "./tts.ts";

const servers: Array<{ close: () => Promise<void> }> = [];

after(async () => {
  await Promise.all(servers.map((server) => server.close()));
});

test("article text keeps the story and drops the page chrome", () => {
  const html = `<html><head><script>alert("secret")</script><style>p{color:red}</style></head><body>
    <nav><p>Skip to the section menu and other site chrome that is long enough.</p></nav>
    <article>
      <h1>Splashdown</h1>
      <p>The capsule splashed down west of Hawaii after a week in orbit.</p>
      <p>Engineers watched the telemetry from the control room for the rest of the morning.</p>
    </article>
    <footer><p>Copyright notice that should not be treated as the story itself.</p></footer>
  </body></html>`;
  const text = extractArticle(html);
  if (!text?.includes("splashed down west of Hawaii")) throw new Error(`story missing: ${text}`);
  if (!text.includes("telemetry")) throw new Error("second paragraph missing");
  if (text.includes("section menu") || text.includes("secret") || text.includes("Copyright")) {
    throw new Error(`chrome leaked: ${text}`);
  }
});

test("a long feed body is kept and the page is not fetched", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-articles-"));
  const story = "The river kept rising through the night and the bridge stayed closed. ".repeat(30);
  let called = false;
  try {
    const text = await resolveItemText(`<p>${story}</p>`, "Short blurb.", "https://example.com/story", {
      cacheDir: path.join(root, "articles"),
      fetch: async () => {
        called = true;
        throw new Error("should not fetch");
      },
    });
    if (called) throw new Error("the page was fetched");
    if (!text.body?.includes("bridge stayed closed")) throw new Error("full text was dropped");
    if (text.body.includes("<p>")) throw new Error("markup was kept");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a short description is replaced by the linked article and then cached", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-articles-"));
  const story = "The capsule splashed down west of Hawaii after a week in orbit. ";
  const page = await serve(
    `<html><article><p>${story.repeat(6)}</p><p>Recovery boats reached it within the hour and brought the crew ashore.</p></article></html>`,
    "text/html",
  );
  let fetches = 0;
  const options = {
    cacheDir: path.join(root, "articles"),
    fetch: async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      fetches += 1;
      return fetch(input, init);
    },
  };
  try {
    const first = await resolveItemText(undefined, "Short blurb about the landing.", page.url, options);
    if (!first.body?.includes("splashed down")) throw new Error(`body was ${first.body}`);
    if (!first.body.includes("Recovery boats")) throw new Error("second paragraph missing");
    if (first.summary?.startsWith("Short blurb")) throw new Error("summary stayed on the blurb");
    const second = await resolveItemText(undefined, "Short blurb about the landing.", page.url, options);
    if (second.body !== first.body) throw new Error("cached body differed");
    if (fetches !== 1) throw new Error(`fetched ${fetches} times`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a blockquote counts as the article and footer text does not", () => {
  const abstract =
    "This book develops the mathematical route from probabilistic PCA through diffusion models and normalising flows.";
  const html = `<html><body><main>
      <blockquote class="abstract">${abstract}</blockquote>
      <footer><p>Site footer that explains how to subscribe to the newsletter and should stay out of the story.</p></footer>
    </main></body></html>`;
  const text = extractArticle(html);
  if (!text?.includes("normalising flows")) throw new Error(`abstract missing: ${text}`);
  if (text.includes("newsletter")) throw new Error("footer leaked");
});

test("named entities in the article are decoded", () => {
  const text = extractArticle("<article><p>The river &amp; the bay. &amp;larr; home after the storm passed.</p></article>");
  if (text !== "The river & the bay. ← home after the storm passed.") throw new Error(`text was ${text}`);
});

test("a failed page fetch keeps the description", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-articles-"));
  try {
    const text = await resolveItemText(undefined, "The launch slipped by one day.", "http://127.0.0.1:1/missing", {
      cacheDir: path.join(root, "articles"),
    });
    if (text.body !== "The launch slipped by one day.") throw new Error(`body was ${text.body}`);
    const stub = await resolveItemText(
      undefined,
      "Article URL: https://example.com/story\n\nComments URL: https://news.ycombinator.com/item?id=1\n\nPoints: 4",
      "http://127.0.0.1:1/missing",
      { cacheDir: path.join(root, "articles") },
    );
    if (stub.body || stub.summary) throw new Error(`stub was kept: ${stub.body}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a feed item stores the fetched article", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-feed-"));
  process.env.HELLO_AGENT_DIR = root;
  const story = "Astronomers found a quiet planet just beyond the known belt. ".repeat(8);
  const page = await serve(`<html><body><article><p>${story}</p></article></body></html>`, "text/html");
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Sky</title><item><title>A quiet planet</title><link>${page.url}</link><description>Points: 3</description></item></channel></rss>`;
  const feed = await serve(rss, "application/rss+xml");
  try {
    await writeFile(
      path.join(root, "feeds.json"),
      `${JSON.stringify({ feeds: [{ id: "sky", name: "Sky", description: "Nightly", url: feed.url }] }, null, 2)}\n`,
    );
    const document = await readFeed("sky");
    const item = document.items[0];
    if (!item) throw new Error("feed had no items");
    if (item.title !== "A quiet planet") throw new Error(`title was ${item.title}`);
    if (!item.body?.includes("quiet planet just beyond")) throw new Error(`body was ${item.body}`);
    if (item.body.includes("Points:")) throw new Error("description replaced the article");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("speech uses the article and stops on a sentence", () => {
  const long = `  The night was clear. ${"The stars were sharp. ".repeat(1_200)}`;
  const spoken = speechText(long);
  if (spoken.length > 20_000 || spoken.length < 12_000) throw new Error(`spoken length was ${spoken.length}`);
  const short = speechText(long, 4_000);
  if (short.length > 4_000 || !short.endsWith(".")) throw new Error(`the page voice was given ${short.length} characters`);
  if (!spoken.endsWith(".")) throw new Error(`spoken ended with ${spoken.slice(-12)}`);
  if (!spoken.startsWith("The night was clear.")) throw new Error("opening was dropped");
  if (speechText("  Hello   there ") !== "Hello there") throw new Error("whitespace was kept");
});

function serve(body: string, type: string): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  const payload = Buffer.from(body);
  const server = createServer((_request, response: ServerResponse) => {
    response.writeHead(200, { "content-type": type, "content-length": payload.length });
    response.end(payload);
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
