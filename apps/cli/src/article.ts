import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { decodeHTML } from "entities";

export const FULL_TEXT_MIN = 1_200;
const BODY_LIMIT = 12_000;
const HTML_LIMIT = 1_500_000;
const FETCH_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const WORKERS = 4;

export interface ItemText {
  readonly summary?: string;
  readonly body?: string;
}

export interface RawFeedItem {
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly full?: string;
  readonly blurb?: string;
  /** The episode's sound, for a podcast. */
  readonly audio?: string;
  /** How long the episode runs, in seconds, when the feed says. */
  readonly audioSeconds?: number;
}

export interface ArticleOptions {
  readonly cacheDir: string;
  readonly fetch?: typeof fetch;
  readonly now?: number;
}

interface CacheRecord {
  readonly url: string;
  readonly text: string;
  readonly at: number;
}

const inflight = new Map<string, Promise<string | undefined>>();

export async function fillItemText(items: readonly RawFeedItem[], options: ArticleOptions): Promise<ItemText[]> {
  const filled = new Array<ItemText>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(WORKERS, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      const item = items[index];
      if (!item) return;
      filled[index] = await resolveItemText(item.full, item.blurb, item.link, options);
    }
  });
  await Promise.all(workers);
  return filled;
}

export async function resolveItemText(
  full: string | undefined,
  blurb: string | undefined,
  link: string | undefined,
  options: ArticleOptions,
): Promise<ItemText> {
  const fullText = plainArticle(full);
  const blurbText = feedStub(blurb) ? undefined : plainArticle(blurb);
  const embedded = longer(fullText, blurbText);
  // A video's page has no text worth reading: what is said in it comes from its transcript, or not at all.
  const video = Boolean(link && /youtube\.com\/(?:watch|shorts)|youtu\.be\//.test(link));
  const fetched = (fullText && fullText.length >= FULL_TEXT_MIN) || video ? undefined : await fetchArticle(link, options);
  const body = capBody(longer(fetched, embedded));
  const summary = excerpt(body ?? blurbText);
  return {
    ...(summary ? { summary } : {}),
    ...(body ? { body } : {}),
  };
}

export function plainArticle(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const stripped = value
    .replace(/<(script|style|noscript|svg|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(stripped)
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > 0 ? text : undefined;
}

export function extractArticle(html: string): string | undefined {
  const cleaned = stripRegions(
    html
      .replace(/<(script|style|noscript|svg|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " "),
    ["nav", "header", "footer", "aside", "form"],
  );
  const region = longestRegion(cleaned, "article") ?? longestRegion(cleaned, "main");
  const focused = region ? blocks(region) : "";
  const page = blocks(cleaned);
  const chosen = focused.length >= 400 ? focused : page.length > focused.length ? page : focused;
  return chosen || plainArticle(region ?? cleaned);
}

export function excerpt(value: string | undefined): string | undefined {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > 220 ? `${text.slice(0, 217)}...` : text;
}

export function readPage(url: string, cacheDir: string): Promise<string | undefined> {
  return fetchArticle(url, { cacheDir });
}

async function fetchArticle(link: string | undefined, options: ArticleOptions): Promise<string | undefined> {
  const url = httpUrl(link);
  if (!url) return undefined;
  const key = url.toString();
  const existing = inflight.get(key);
  if (existing) return existing;
  const run = fetchArticleOnce(url, options).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, run);
  return run;
}

async function fetchArticleOnce(url: URL, options: ArticleOptions): Promise<string | undefined> {
  const cached = await readCache(options.cacheDir, url, options.now ?? Date.now());
  if (cached !== undefined) return cached;
  const fetchImpl = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        accept: "text/html, application/xhtml+xml, text/plain;q=0.5",
        "user-agent": "hello-rss/0.2",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return undefined;
  }
  if (!response.ok || !httpUrl(response.url || url.toString())) return undefined;
  const type = response.headers.get("content-type") ?? "";
  if (type && !/text\/html|application\/xhtml\+xml|text\/plain/i.test(type)) return undefined;
  // A page can stall after its headers. The time limit then fails the body, and that page is simply not read.
  const bytes = await readLimited(response, HTML_LIMIT).catch(() => undefined);
  if (!bytes) return undefined;
  const html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const text = /text\/plain/i.test(type) ? plainArticle(html) : extractArticle(html);
  const body = capBody(text);
  if (!body) return undefined;
  await writeCache(options.cacheDir, url, body, options.now ?? Date.now());
  return body;
}

function blocks(html: string): string {
  const parts: string[] = [];
  for (const match of html.matchAll(/<(p|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = plainArticle(match[2])?.replace(/\s+/g, " ").trim();
    if (!text || text.length < 40) continue;
    parts.push(text);
  }
  return parts.join("\n\n");
}

function stripRegions(html: string, tags: readonly string[]): string {
  let next = html;
  for (const tag of tags) {
    next = next.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, "gi"), " ");
  }
  return next;
}

function feedStub(value: string | undefined): boolean {
  if (!value) return false;
  return value.includes("Comments URL:") && value.includes("Article URL:");
}

function longestRegion(html: string, tag: string): string | undefined {
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  let best: string | undefined;
  for (const match of html.matchAll(pattern)) {
    const inner = match[1];
    if (!inner) continue;
    if (!best || inner.length > best.length) best = inner;
  }
  return best;
}

function capBody(text: string | undefined): string | undefined {
  if (!text) return undefined;
  if (text.length <= BODY_LIMIT) return text;
  const cut = text.slice(0, BODY_LIMIT);
  const breakAt = cut.lastIndexOf("\n\n");
  const chosen = breakAt > BODY_LIMIT * 0.6 ? cut.slice(0, breakAt) : cut;
  return `${chosen.trim()}...`;
}

function longer(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) return right;
  if (!right) return left;
  return right.length > left.length ? right : left;
}

function httpUrl(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  return url;
}

async function readLimited(response: Response, limit: number): Promise<Uint8Array | undefined> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return undefined;
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > limit ? undefined : bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readCache(directory: string, url: URL, now: number): Promise<string | undefined> {
  try {
    const parsed = JSON.parse(await readFile(cachePath(directory, url), "utf8")) as unknown;
    if (!isCacheRecord(parsed) || parsed.url !== url.toString()) return undefined;
    if (now - parsed.at > CACHE_TTL_MS) return undefined;
    return parsed.text;
  } catch {
    return undefined;
  }
}

async function writeCache(directory: string, url: URL, text: string, now: number): Promise<void> {
  const record: CacheRecord = { url: url.toString(), text, at: now };
  try {
    await mkdir(directory, { recursive: true });
    const file = cachePath(directory, url);
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    await rename(temporary, file);
  } catch {
    return undefined;
  }
}

function cachePath(directory: string, url: URL): string {
  const name = createHash("sha256").update(url.toString()).digest("hex");
  return path.join(directory, `${name}.v2.json`);
}

function decodeEntities(value: string): string {
  const once = decodeHTML(value);
  if (once === value || !once.includes("&")) return once;
  return decodeHTML(once);
}

function isCacheRecord(value: unknown): value is CacheRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.url === "string" && typeof record.text === "string" && typeof record.at === "number";
}
