import { addFeed, listFeedSources, updateFeed, agentDirectory, openFeed, type FeedSource } from "./feeds.ts";
import { readStoredFeed } from "./feed-store.ts";
import { fileSource } from "./bands.ts";

const USUAL = ["/feed", "/rss", "/rss.xml", "/atom.xml", "/feed.xml", "/index.xml", "/feeds/main", "/blog/rss.xml", "/blog/feed"];
const PAGE_TIMEOUT_MS = 15_000;

/** The feed addresses a web page names in its head, in the order it names them. */
export function feedLinks(html: string, base: string): string[] {
  const found: string[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/rel\s*=\s*["']?[^"'>]*alternate/i.test(tag) || !/type\s*=\s*["']?application\/(?:rss|atom)\+xml/i.test(tag)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href) continue;
    try {
      const url = new URL(href.replace(/&amp;/g, "&"), base).toString();
      if (!found.includes(url)) found.push(url);
    } catch {
      // Not an address. The next link may be one.
    }
  }
  return found;
}

/** A site or feed address as someone types it: with or without the scheme. */
export function addressFrom(input: string): string {
  const text = input.trim();
  if (!text) throw new Error("Paste the address of a site or a feed");
  const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  if (!url.hostname.includes(".")) throw new Error("That does not look like a web address");
  return url.toString();
}

export function nameFromHost(address: string): string {
  const host = new URL(address).hostname.replace(/^www\./, "");
  const first = host.split(".")[0] ?? host;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/**
 * Sites whose feed is not named on the page, or not where the usual places look: a YouTube channel, an Apple
 * Podcasts show, a subreddit. Gives the feed addresses to try first, or a sentence when the site has none.
 */
export async function knownFeeds(address: string, read: (url: string) => Promise<string> = readText): Promise<{ readonly urls: readonly string[]; readonly none?: string }> {
  const url = new URL(address);
  const host = url.hostname.replace(/^(?:www|m|old)\./, "");
  if (host === "youtube.com" || host === "youtu.be") {
    const direct = /^\/channel\/(UC[\w-]{22})/.exec(url.pathname)?.[1] ?? url.searchParams.get("channel_id");
    if (direct) return { urls: [`https://www.youtube.com/feeds/videos.xml?channel_id=${direct}`] };
    const list = url.searchParams.get("list");
    if (list) return { urls: [`https://www.youtube.com/feeds/videos.xml?playlist_id=${list}`] };
    const page = await read(address).catch(() => "");
    const id = /"externalId":"(UC[\w-]{22})"/.exec(page)?.[1] ?? /channel_id=(UC[\w-]{22})/.exec(page)?.[1] ?? /"channelId":"(UC[\w-]{22})"/.exec(page)?.[1];
    return id ? { urls: [`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`] } : { urls: [], none: "That YouTube page names no channel. Paste the channel's address, such as youtube.com/@name." };
  }
  if (host === "podcasts.apple.com" || host === "itunes.apple.com") {
    const id = /\/id(\d+)/.exec(url.pathname)?.[1];
    if (!id) return { urls: [] };
    const found = await read(`https://itunes.apple.com/lookup?id=${id}&entity=podcast`).catch(() => "");
    try {
      const feedUrl = (JSON.parse(found) as { results?: { feedUrl?: string }[] }).results?.find((item) => item.feedUrl)?.feedUrl;
      if (feedUrl) return { urls: [feedUrl] };
    } catch {
      // Not an answer from Apple. The page itself is tried next.
    }
    return { urls: [], none: "Apple did not give this podcast's feed. Try the podcast's own website." };
  }
  if (host === "reddit.com") {
    const sub = /^\/(r|user|u)\/([\w-]+)/.exec(url.pathname);
    if (sub) return { urls: [`https://www.reddit.com/${sub[1] === "u" ? "user" : sub[1]}/${sub[2]}/.rss`, `https://old.reddit.com/${sub[1] === "u" ? "user" : sub[1]}/${sub[2]}/.rss`], none: "Reddit is turning feed readers away just now. Try again later." };
  }
  if (host === "x.com" || host === "twitter.com") {
    return { urls: [], none: "X gives no feed for an account. A single post can be added to your Library instead." };
  }
  return { urls: [] };
}

async function readText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS), headers: { accept: "text/html,application/json;q=0.9,*/*;q=0.8" } });
  return response.ok ? response.text() : "";
}

/**
 * Follow a site from its address alone. The address may be the feed itself or
 * the site: a site's page is read for the feed it names, and then the usual
 * places are tried. The source takes the feed's own title as its name.
 */
export async function followAddress(input: string): Promise<FeedSource> {
  const address = addressFrom(input);
  const existing = await listFeedSources();
  const already = existing.find((feed) => sameAddress(feed.url, address));
  if (already) throw new Error(`You already follow ${already.name}`);

  const known = await knownFeeds(address);
  if (known.none && known.urls.length === 0) throw new Error(known.none);
  const candidates = [address];
  try {
    const response = await fetch(address, { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS), headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" } });
    const body = response.ok ? (await response.text()).slice(0, 400_000) : "";
    if (!/^\s*(?:<\?xml|<rss|<feed|<rdf)/i.test(body)) {
      candidates.length = 0;
      candidates.push(...feedLinks(body, address));
    }
  } catch {
    // The page could not be read. The usual places may still answer.
  }
  candidates.unshift(...known.urls.filter((url) => !candidates.includes(url)));
  const origin = new URL(address).origin;
  for (const place of known.urls.length > 0 ? [] : USUAL) {
    const url = `${origin}${place}`;
    if (!candidates.includes(url)) candidates.push(url);
  }

  const name = uniqueName(nameFromHost(address), existing);
  for (const url of candidates.slice(0, 12)) {
    const known = existing.find((feed) => sameAddress(feed.url, url));
    if (known) throw new Error(`You already follow ${known.name}`);
    let added: FeedSource;
    try {
      added = await addFeed({ name, url });
    } catch {
      continue;
    }
    const title = (await readStoredFeed(added.id, agentDirectory())).document?.title?.trim();
    if (title && title.length <= 80 && title !== added.name && !existing.some((feed) => feed.name === title)) {
      return updateFeed(added.id, { name: title }).catch(() => added);
    }
    return added;
  }
  throw new Error(known.none ?? "No feed was found at that address. Try the site's blog or news page, or ask the Editor to find a source.");
}

export function toOpml(feeds: readonly FeedSource[]): string {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head><title>Reader sources</title></head>",
    "  <body>",
    ...feeds.map((feed) => `    <outline type="rss" text="${escape(feed.name)}" title="${escape(feed.name)}" xmlUrl="${escape(feed.url)}"${feed.description ? ` description="${escape(feed.description)}"` : ""}/>`),
    "  </body>",
    "</opml>",
    "",
  ].join("\n");
}

/** The feeds an OPML file lists: each outline that has a feed address. */
export function fromOpml(opml: string): { name: string; url: string }[] {
  const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
  const found: { name: string; url: string }[] = [];
  for (const tag of opml.match(/<outline\b[^>]*>/gi) ?? []) {
    const attribute = (key: string) => new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
    const address = attribute("xmlUrl");
    const url = unescape(address?.[1] ?? address?.[2] ?? "").trim();
    if (!/^https?:\/\//i.test(url) || found.some((item) => item.url === url)) continue;
    const label = attribute("title") ?? attribute("text");
    found.push({ name: unescape(label?.[1] ?? label?.[2] ?? "").trim().slice(0, 80) || nameFromHost(url), url });
  }
  return found;
}

/** Follow everything an OPML file lists. One that is already followed, or cannot be read, is passed over and named. */
export async function importOpml(opml: string): Promise<{ added: string[]; skipped: string[]; failed: string[] }> {
  const listed = fromOpml(opml);
  if (listed.length === 0) throw new Error("That file lists no feeds. It should be an OPML file exported from another reader.");
  const result = { added: [] as string[], skipped: [] as string[], failed: [] as string[] };
  for (const item of listed.slice(0, 300)) {
    const existing = await listFeedSources();
    if (existing.some((feed) => sameAddress(feed.url, item.url))) {
      result.skipped.push(item.name);
      continue;
    }
    try {
      await addFeed({ name: uniqueName(item.name, existing), url: item.url });
      result.added.push(item.name);
    } catch {
      result.failed.push(item.name);
    }
  }
  return result;
}

function uniqueName(name: string, existing: readonly FeedSource[]): string {
  const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!existing.some((feed) => feed.id === slug(name) || feed.name === name)) return name;
  for (let suffix = 2; suffix < 50; suffix += 1) {
    const next = `${name} ${suffix}`;
    if (!existing.some((feed) => feed.id === slug(next) || feed.name === next)) return next;
  }
  return `${name} ${Date.now() % 10_000}`;
}

function sameAddress(left: string, right: string): boolean {
  const tidy = (value: string) => value.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "").toLowerCase();
  return tidy(left) === tidy(right);
}

/** Puts a newly followed feed in the section it belongs to, when there are sections and one fits. */
export async function fileFollowed(feed: { readonly id: string; readonly name: string; readonly description?: string }): Promise<{ readonly section: { readonly id: string; readonly name: string } | null; readonly why: string }> {
  try {
    const titles = (await openFeed(feed.id)).items.map((item) => item.title);
    return await fileSource({ id: feed.id, name: feed.name, ...(feed.description ? { description: feed.description } : {}), titles });
  } catch {
    return { section: null, why: "" };
  }
}
