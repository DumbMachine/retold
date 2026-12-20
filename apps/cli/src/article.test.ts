import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { cutShort, extractArticle, readPage, resolveItemText } from "./article.ts";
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

test("speech reads an article to its end", () => {
  const long = `  The night was clear. ${"The stars were sharp. ".repeat(3_000)}That was the end.`;
  const spoken = speechText(long);
  if (!spoken.startsWith("The night was clear.") || !spoken.endsWith("That was the end.")) throw new Error(`spoken was cut to ${spoken.length}`);
  const short = speechText(long, 4_000);
  if (short.length > 4_000 || !short.endsWith(".")) throw new Error(`the page voice was given ${short.length} characters`);
  if (speechText("  Hello   there ") !== "Hello there") throw new Error("whitespace was kept");
});

test("a long page is kept to its last line", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-articles-"));
  const page = await serve(`<html><article>${"<p>The river kept rising through the night and the bridge stayed closed.</p>".repeat(900)}<p>And that is how it ended.</p></article></html>`, "text/html");
  try {
    const options = { cacheDir: path.join(root, "articles") };
    const text = await resolveItemText(undefined, "Blurb.", page.url, options);
    if ((text.body?.length ?? 0) < 60_000 || !text.body?.endsWith("And that is how it ended.")) throw new Error(`kept ${text.body?.length}`);
    // A feed that sends only a long opening is read from the page. One that sends everything is not.
    const opening = "The water had been climbing since noon, and nobody on the bank had slept. ".repeat(30);
    const teaser = await resolveItemText(`<p>${opening}</p><p><a href="#">Continue reading</a></p>`, undefined, page.url, options);
    if (!teaser.body?.endsWith("And that is how it ended.")) throw new Error("the opening was taken for the article");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("everything an article is made of is kept, in order, and what surrounds it is not", () => {
  const html = `<html><body><main><article><h1>How to tune an engine</h1>
    <p>An engine is tuned in three steps, and the order matters a good deal.</p>
    <h2><a href="#steps">The steps</a></h2>
    <ol><li>Warm it.</li><li><p>Set the idle</p></li><li>Listen</li></ol>
    <article class="card"><p>A card about another story, sitting in the middle of this article.</p></article>
    <p>It worked.</p>
    <table><tr><th>Engine</th><th>Idle</th></tr><tr><td>Diesel</td><td>700</td></tr></table>
    <pre>set idle 700</pre>
    <ul><li><a href="/a">Another post you may like</a></li><li><a href="/b">And one more of them</a></li></ul>
    <p>Share</p><button>Subscribe to everything we publish every day</button>
    <p>The last paragraph is after all of that and is part of the article.</p>
    <h3>Related</h3>
  </article></main></body></html>`;
  const text = extractArticle(html) ?? "";
  let from = -1;
  for (const part of ["three steps", "The steps", "Warm it.", "Set the idle", "Listen", "It worked.", "Engine, Idle", "Diesel, 700", "set idle 700", "The last paragraph"]) {
    const at = text.indexOf(part, from + 1);
    if (at < 0) throw new Error(`${part} is missing or out of order: ${text}`);
    from = at;
  }
  for (const part of ["Another post", "Share", "Subscribe", "Related"]) if (text.includes(part)) throw new Error(`${part} leaked`);
});

test("a page that does not mark its article is read from the element that holds it", () => {
  const prose = "<p>The boat left the harbour before dawn and did not come back for two days.</p>";
  const text = extractArticle(`<body><div class="side"><h3>Archive</h3><ul><li>Some old thing</li></ul></div><div class="post">${prose.repeat(8)}<ul><li>One net</li></ul>${prose}</div></body>`) ?? "";
  if (!text.includes("One net") || text.includes("Archive") || text.includes("Some old thing")) throw new Error(text);
});

test("a text that stops early is known by how it ends", () => {
  for (const text of ["And then the…", "And then the...", "It was late. Read more", "It was late. Continue reading →", "Late. [...]"]) if (!cutShort(text)) throw new Error(text);
  for (const text of ["And that was all.", "She liked to read more than he did."]) if (cutShort(text)) throw new Error(text);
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

test("a page that cannot be read says why, and a check for robots is not taken for the page", async () => {
  const cacheDir = await mkdtemp(path.join(tmpdir(), "hello-page-"));
  const answering = (body: string, init: ResponseInit) => (async () => new Response(body, init)) as typeof fetch;
  const html = { headers: { "content-type": "text/html" } };
  const why = async (name: string, fetchImpl: typeof fetch) => {
    const read = await readPage(`https://example.com/${name}`, { cacheDir, fetch: fetchImpl });
    return "trouble" in read ? read.trouble : `read: ${read.text}`;
  };
  assert.equal(await why("gone", answering("", { status: 404 })), "There is no page at that address.");
  assert.equal(await why("refused", answering("", { status: 403 })), "The site does not let the app read it.");
  assert.equal(await why("down", (async () => Promise.reject(new TypeError("fetch failed"))) as typeof fetch), "The site could not be reached.");
  assert.match(await why("robots", answering("<main><p>Unfortunately, bots use DuckDuckGo too.</p><p>Please complete the following challenge to confirm this search was made by a human.</p></main>", html)), /proof that a person/);
  assert.match(await why("google", answering("<main><p>If you're having trouble accessing Google Search, please click here, or send feedback.</p></main>", html)), /proof that a person/);
  assert.match(await why("fine", answering(`<article><p>${"A real sentence about the subject. ".repeat(20)}</p></article>`, html)), /^read: A real sentence/);
});
