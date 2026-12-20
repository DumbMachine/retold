import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { decodeHTML } from "entities";

export const FULL_TEXT_MIN = 1_200;
/** A download larger than this is not an article. It guards the program's memory: the text of a page is never cut. */
const HTML_LIMIT = 12_000_000;
const FETCH_TIMEOUT_MS = 20_000;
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

const inflight = new Map<string, Promise<PageRead>>();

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
  const whole = fullText !== undefined && fullText.length >= FULL_TEXT_MIN && !cutShort(fullText);
  const fetched = whole || video ? undefined : await fetchArticle(link, options);
  const body = longer(fetched, embedded);
  const summary = excerpt(body ?? blurbText);
  return {
    ...(summary ? { summary } : {}),
    ...(body ? { body } : {}),
  };
}

/** Whether a text stops before its article does: a feed that sends the opening and a link, or a text an older version cut. */
export function cutShort(text: string): boolean {
  const end = text.trimEnd().slice(-160);
  return /(?:\.\.\.|…|\[(?:\.\.\.|…)\])$/.test(end) || /(?:continue reading|read more|read the (?:rest|full|whole)\b[^.!?\n]*|keep reading)\W*$/i.test(end);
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

/** The text of a page's article, whole and in its own order: paragraphs, subheadings, lists, tables and code. */
export function extractArticle(html: string): string | undefined {
  let cleaned = html.replace(/<(script|style|noscript|svg|iframe|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  for (const tag of ["nav", "header", "footer", "aside", "button", "select", "form"]) cleaned = without(cleaned, tag);
  const region = longestRegion(cleaned, "article") ?? longestRegion(cleaned, "main");
  const focused = region ? segments(region) : "";
  if (focused.length >= 400) return focused;
  const body = textHolder(cleaned);
  const page = body ? segments(body) : "";
  return (page.length > focused.length ? page : focused) || plainArticle(region ?? cleaned);
}

export function excerpt(value: string | undefined): string | undefined {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > 220 ? `${text.slice(0, 217)}...` : text;
}

/** A page's text, or one sentence saying why there is none. */
export type PageRead = { readonly text: string } | { readonly trouble: string };

/** Reads a page, and says why when it cannot. */
export function readPage(url: string, options: ArticleOptions): Promise<PageRead> {
  return fetchPage(url, options);
}

async function fetchArticle(link: string | undefined, options: ArticleOptions): Promise<string | undefined> {
  const read = await fetchPage(link, options);
  return "text" in read ? read.text : undefined;
}

async function fetchPage(link: string | undefined, options: ArticleOptions): Promise<PageRead> {
  const url = httpUrl(link);
  if (!url) return { trouble: "That is not the address of a web page." };
  const key = url.toString();
  const existing = inflight.get(key);
  if (existing) return existing;
  const run = fetchPageOnce(url, options).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, run);
  return run;
}

async function fetchPageOnce(url: URL, options: ArticleOptions): Promise<PageRead> {
  const cached = await readCache(options.cacheDir, url, options.now ?? Date.now());
  if (cached !== undefined && !asksForPerson(cached)) return { text: cached };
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
  } catch (error: unknown) {
    return { trouble: error instanceof Error && error.name === "TimeoutError" ? "The site took too long to answer." : "The site could not be reached." };
  }
  if (!response.ok) return { trouble: refusal(response.status) };
  if (!httpUrl(response.url || url.toString())) return { trouble: "The page sent the app somewhere it cannot go." };
  const type = response.headers.get("content-type") ?? "";
  if (type && !/text\/html|application\/xhtml\+xml|text\/plain/i.test(type)) return { trouble: "It is a file and not a page of text." };
  // A page can stall after its headers. The time limit then fails the body, and that page is simply not read.
  const bytes = await readLimited(response, HTML_LIMIT).catch(() => undefined);
  if (!bytes) return { trouble: "The page stopped arriving partway, or is too large." };
  const html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const text = /text\/plain/i.test(type) ? plainArticle(html) : extractArticle(html);
  if (!text) return { trouble: "The page has no text to read without a browser." };
  if (asksForPerson(text)) return { trouble: "The site asked for proof that a person is reading, and showed nothing else." };
  await writeCache(options.cacheDir, url, text, options.now ?? Date.now());
  return { text };
}

/** Why a site turned the app away, in words. */
function refusal(status: number): string {
  if (status === 404 || status === 410) return "There is no page at that address.";
  if (status === 402) return "The page is only for people who pay.";
  if (status === 429) return "The site is refusing more visits for now.";
  if (status >= 500) return "The site is having trouble of its own.";
  return "The site does not let the app read it.";
}

/** A page that answers with a check for robots has a little text, none of it what was asked for. */
export function asksForPerson(text: string): boolean {
  return (
    text.length < 800 &&
    /made by a human|bots use DuckDuckGo|trouble accessing Google Search|verify(?:ing)? (?:that )?you(?:'|’)?(?: a|)re (?:a |not a )?(?:human|robot)|checking your browser|enable javascript and cookies to continue|unusual traffic from your|complete the (?:following |security )?(?:challenge|captcha|check)/i.test(text)
  );
}

const TAG = /<(\/?)([a-z][a-z0-9]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
/** Where one run of text ends and the next begins. */
const BLOCKS = new Set("p div section article main ul ol li dl dt dd h1 h2 h3 h4 h5 h6 blockquote pre table tr figure figcaption hr details summary".split(" "));
/** Blocks that say what their text is, so a short one is still kept. A line in a bare div has to look like prose. */
const NAMED = new Set("p li dt dd h2 h3 h4 h5 h6 blockquote pre tr figcaption summary".split(" "));
/** Inside one of these a line of a few words is still an entry of its own. */
const LISTED = new Set(["li", "dt", "dd", "tr", "blockquote"]);
/** The title is the post's own, and is said before its text. */
const UNSPOKEN = new Set(["h1"]);

/**
 * Reads the blocks of a page in order. Only what is plainly not the article is passed over: a line that is all links,
 * a label of a few words that ends no sentence, and a heading with nothing under it.
 */
function segments(html: string): string {
  const kept: { readonly level: number; readonly text: string }[] = [];
  const open: string[] = [];
  let held = "";
  let linked = "";
  let links = 0;
  const flush = () => {
    const text = plainArticle(held)?.replace(/\s+/g, " ").trim() ?? "";
    const ofLinks = plainArticle(linked)?.replace(/\s+/g, " ").trim().length ?? 0;
    held = "";
    linked = "";
    if (!text || !/[\p{L}\p{N}]/u.test(text) || open.some((tag) => UNSPOKEN.has(tag))) return;
    const kind = [...open].reverse().find((tag) => NAMED.has(tag)) ?? "div";
    const level = /^h[2-6]$/.test(kind) ? Number(kind[1]) : 0;
    if (level === 0) {
      if (ofLinks > text.length * 0.8) return;
      const prose = text.length >= 40 || /[.!?:;…]["'”’)\]]*$/.test(text);
      if (!prose && (kind === "p" || kind === "div" || kind === "figcaption") && !open.some((tag) => LISTED.has(tag))) return;
      if (kind === "div" && !/[.!?:…]["'”’)\]]*$/.test(text)) return;
    }
    while (level > 0 && (kept.at(-1)?.level ?? 0) >= level) kept.pop();
    kept.push({ level, text });
  };
  let from = 0;
  for (const match of html.matchAll(TAG)) {
    const text = html.slice(from, match.index);
    held += text;
    if (links > 0) linked += text;
    from = match.index + match[0].length;
    const closing = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();
    if (tag === "a") {
      links = closing ? Math.max(0, links - 1) : links + 1;
    } else if (tag === "br") {
      held += " ";
    } else if (tag === "td" || tag === "th") {
      if (!closing && held.trim()) held += ", ";
    } else if (BLOCKS.has(tag)) {
      flush();
      const at = open.lastIndexOf(tag);
      if (closing && at >= 0) open.length = at;
      else if (!closing && tag !== "hr") {
        // A paragraph, an item or a row left open ends where the next one begins.
        if ((tag === "p" || tag === "tr") && open.at(-1) === tag) open.pop();
        open.push(tag);
      }
    }
  }
  held += html.slice(from);
  flush();
  while ((kept.at(-1)?.level ?? 0) > 0) kept.pop();
  return kept.map((item) => item.text).join("\n\n");
}

/** On a page that does not mark its article, the smallest element that holds nearly all of its paragraphs. */
function textHolder(html: string): string | undefined {
  const open: { readonly tag: string; readonly from: number; size: number }[] = [];
  const closed: { readonly from: number; readonly to: number; readonly size: number }[] = [];
  let total = 0;
  for (const match of html.matchAll(TAG)) {
    const tag = (match[2] ?? "").toLowerCase();
    if (!/^(?:body|div|section|td|p)$/.test(tag)) continue;
    const to = match.index + match[0].length;
    if (match[1] !== "/") {
      if (tag === "p" && open.at(-1)?.tag === "p") open.pop();
      open.push({ tag, from: to, size: 0 });
      continue;
    }
    const at = open.findLastIndex((item) => item.tag === tag);
    const item = open[at];
    if (!item) continue;
    open.length = at;
    if (tag === "p") {
      const size = plainArticle(html.slice(item.from, match.index))?.length ?? 0;
      if (size < 40) continue;
      total += size;
      for (const around of open) around.size += size;
    } else closed.push({ from: item.from, to: match.index, size: item.size });
  }
  if (total === 0) return undefined;
  const holders = closed.filter((item) => item.size >= total * 0.85).sort((left, right) => left.to - left.from - (right.to - right.from));
  return holders[0] ? html.slice(holders[0].from, holders[0].to) : html;
}

/** Every outermost element of one name, matched to its own closing tag, so one inside another does not end it early. */
function regions(html: string, tag: string): { readonly from: number; readonly to: number; readonly end: number }[] {
  const found: { from: number; to: number; end: number }[] = [];
  const marks = [...html.matchAll(new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi"))];
  for (let at = 0; at < marks.length; at += 1) {
    const first = marks[at];
    if (!first || first[1] === "/") continue;
    let depth = 0;
    let last = -1;
    for (let next = at; next < marks.length; next += 1) {
      depth += marks[next]?.[1] === "/" ? -1 : 1;
      if (depth === 0) {
        last = next;
        break;
      }
    }
    // One never closed is not a region. What it opened on is left as it is.
    const close = marks[last];
    if (!close) continue;
    found.push({ from: first.index, to: close.index + close[0].length, end: close.index });
    at = last;
  }
  return found;
}

/** The page without its menus and the like. One that holds most of the page's text is the page, whatever it is called. */
function without(html: string, tag: string): string {
  const found = regions(html, tag);
  if (found.length === 0) return html;
  const size = (part: string) => plainArticle(part)?.length ?? 0;
  const whole = size(html);
  let next = "";
  let from = 0;
  for (const item of found) {
    if (size(html.slice(item.from, item.to)) > whole / 2) continue;
    next += `${html.slice(from, item.from)} `;
    from = item.to;
  }
  return next + html.slice(from);
}

function feedStub(value: string | undefined): boolean {
  if (!value) return false;
  return value.includes("Comments URL:") && value.includes("Article URL:");
}

function longestRegion(html: string, tag: string): string | undefined {
  return regions(html, tag)
    .map((item) => html.slice(html.indexOf(">", item.from) + 1, item.end))
    .sort((left, right) => right.length - left.length)[0];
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
  return path.join(directory, `${name}.v3.json`);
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
